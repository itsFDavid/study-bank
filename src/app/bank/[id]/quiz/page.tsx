import { prisma } from "@/lib/prisma";
import QuizRunner from "@/components/QuizRunner";
import ReviewSection from "@/components/ReviewSection";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { getSessionUser } from "@/lib/session";
import { secondsRemaining } from "@/lib/quiz";
import { createQuizSession, findQuizSession, readAnswers } from "@/lib/quiz-session";

interface PageProps {
  params: Promise<{ id: string }>;
}

// Lo que viaja al navegador: NUNCA incluye las respuestas correctas,
// solo cuántas hay (para saber si es de selección múltiple).
interface QuizQuestionData {
  id: string;
  questionText: string;
  options: string[];
  answerCount: number;
}

export default async function QuizPage({ params }: PageProps) {
  const { id } = await params;
  const user = await getSessionUser();

  const bank = await prisma.bank.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      isPublic: true,
      allowReviews: true,
      maxAttempts: true,
      allowRevealKey: true,
      timeLimit: true,
      userId: true,
      reviews: {
        include: { user: { select: { id: true, name: true, image: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      },
      questions: {
        select: { id: true, questionText: true, options: true, answers: true },
      },
    },
  });

  if (!bank) return notFound();

  // Control de acceso del lado del servidor
  const isOwner = bank.userId === user?.id;
  if (!bank.isPublic && !isOwner) {
    return redirect("/");
  }

  // Banco público sin sesión: la página del banco crea el usuario temporal
  // al pulsar "Iniciar cuestionario" y regresa aquí.
  if (!user) {
    return redirect(`/bank/${id}`);
  }

  // Validación semántica de registros existentes
  if (bank.questions.length === 0) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-slate-50 text-center font-sans">
        <h1 className="text-xl font-bold text-slate-900 mb-2 uppercase tracking-wide">
          ¡Ups! Banco vacío
        </h1>
        <p className="text-xs text-slate-500 mb-6 leading-relaxed">
          Necesitas agregar preguntas antes de poder iniciar una sesión práctica
          de simulación.
        </p>
        <Link
          href={`/bank/${bank.id}`}
          className="text-xs font-bold uppercase tracking-wider text-blue-950 hover:text-blue-800 underline"
        >
          Volver a agregar preguntas
        </Link>
      </div>
    );
  }

  // El intento vive en el servidor: si ya hay uno en curso se retoma (mismo orden,
  // mismas respuestas y el tiempo que quedaba); si no, se crea uno nuevo.
  let session = await findQuizSession(user.id, bank.id);

  if (!session) {
    const attemptCount = await prisma.attempt.count({
      where: { bankId: id, userId: user.id },
    });

    if (bank.maxAttempts > 0 && attemptCount >= bank.maxAttempts) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center p-8 bg-slate-50 text-center font-sans gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-md w-full shadow-sm space-y-4">
            <span className="text-[10px] font-bold font-mono tracking-widest text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200 uppercase">
              Acceso Bloqueado
            </span>
            <h1 className="text-lg font-bold text-slate-900 mt-2">
              Límite de intentos alcanzado
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              Has utilizado todos los intentos disponibles para este banco de
              preguntas ({bank.maxAttempts} de {bank.maxAttempts}).
            </p>
            <Link
              href={`/bank/${bank.id}`}
              className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 border border-slate-300 px-4 py-2 rounded hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={14} /> Volver al banco
            </Link>
          </div>
        </div>
      );
    }

    session = await createQuizSession({
      userId: user.id,
      bankId: bank.id,
      questionIds: bank.questions.map((q) => q.id),
      timeLimitMinutes: bank.timeLimit,
    });
  }

  // Preguntas en el orden guardado; las respuestas correctas se quedan en el servidor
  const byId = new Map(bank.questions.map((q) => [q.id, q]));
  const selectedQuestions: QuizQuestionData[] = session.questionIds.flatMap((qid) => {
    const q = byId.get(qid);
    return q
      ? [{ id: q.id, questionText: q.questionText, options: q.options, answerCount: q.answers.length }]
      : [];
  });

  // Todas las preguntas del intento fueron eliminadas: empezar de nuevo
  if (selectedQuestions.length === 0) {
    await prisma.quizSession.deleteMany({ where: { id: session.id } });
    return redirect(`/bank/${bank.id}/quiz`);
  }

  const validIds = new Set(selectedQuestions.map((q) => q.id));
  const savedAnswers = Object.fromEntries(
    Object.entries(readAnswers(session.answers)).filter(([qid]) => validIds.has(qid)),
  );
  const initialIndex = Math.min(session.currentIndex, selectedQuestions.length - 1);
  const resumed = Object.keys(savedAnswers).length > 0 || initialIndex > 0;

  const isRegistered = !user.isGuest;
  const userExistingReview = isRegistered
    ? await prisma.review.findFirst({
        where: { bankId: bank.id, userId: user.id },
        select: { id: true },
      })
    : null;

  // Sección de reseñas completa (lista + formulario); QuizRunner la muestra al final de los resultados
  const reviewsSection = (
    <ReviewSection
      reviews={bank.reviews}
      allowReviews={bank.allowReviews}
      bankId={bank.id}
      isOwner={isOwner}
      hasSession={isRegistered}
      userAlreadyReviewed={!!userExistingReview}
      currentUserId={user.id}
    />
  );

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4 font-sans">
      <div className="max-w-4xl mx-auto mb-6">
        <Link
          href={`/bank/${bank.id}`}
          className="inline-flex items-center text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft size={14} className="mr-1.5" /> Salir del examen
        </Link>
      </div>

      {/* Inyección de los parámetros de negocio tipados al componente de UI */}
      <QuizRunner
        key={session.id}
        sessionId={session.id}
        questions={selectedQuestions}
        bankId={bank.id}
        initialAnswers={savedAnswers}
        initialIndex={initialIndex}
        initialSecondsRemaining={secondsRemaining(session.expiresAt)}
        resumed={resumed}
        reviewsSection={reviewsSection}
        allowRevealKey={bank.allowRevealKey}
      />
    </div>
  );
}
