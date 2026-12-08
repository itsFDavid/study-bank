// src/app/bank/[id]/page.tsx
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/session";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Clock, Target, Eye, Globe, Lock } from "lucide-react";
import BankSettingsForm from "@/components/BankSettingsForm";
import ReviewSection from "@/components/ReviewSection";
import QuestionForm from "@/components/QuestionForm";
import QuestionItem from "@/components/QuestionItem";
import BankPagination from "@/components/BankPagination";
import DeleteBankButton from "@/components/DeleteBankButton";
import OwnerTabs from "@/components/OwnerTabs";
import StartQuizButton from "@/components/StartQuizButton";

interface BankPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; limit?: string }>;
}

// Debe coincidir con las opciones de BankPagination
const ALLOWED_LIMITS = [10, 15, 20, 30, 40, 50, 100];

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

export default async function BankPage({ params, searchParams }: BankPageProps) {
  const resolvedParams = await params;
  const resolvedQueryParams = await searchParams;

  const requestedLimit = parsePositiveInt(resolvedQueryParams.limit, 10);
  const currentLimit = ALLOWED_LIMITS.includes(requestedLimit) ? requestedLimit : 10;
  const requestedPage = parsePositiveInt(resolvedQueryParams.page, 1);

  const user = await getSessionUser();
  const currentUserId = user?.id;
  const hasSession = !!user;
  // Solo cuentas de Google pueden reseñar o administrar; el invitado solo resuelve
  const isRegistered = !!user && !user.isGuest;

  // 1. Metadata del banco + conteo de preguntas en una sola consulta
  const bankInfo = await prisma.bank.findUnique({
    where: { id: resolvedParams.id },
    include: {
      reviews: {
        include: { user: { select: { id: true, name: true, image: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      },
      _count: { select: { questions: true } },
    },
  });

  if (!bankInfo) return notFound();

  const isOwner = !!currentUserId && bankInfo.userId === currentUserId;
  if (!bankInfo.isPublic && !isOwner) {
    return redirect("/");
  }

  const userExistingReview = isRegistered
    ? await prisma.review.findFirst({
        where: { bankId: resolvedParams.id, userId: currentUserId },
        select: { id: true },
      })
    : null;

  // Intento en curso de esta persona (para mostrar "Continuar")
  const activeSession = currentUserId
    ? await prisma.quizSession.findUnique({
        where: { userId_bankId: { userId: currentUserId, bankId: resolvedParams.id } },
        select: { id: true },
      })
    : null;

  // 2. Paginación (con la página acotada al rango real)
  const totalItems = bankInfo._count.questions;
  const totalPages = Math.max(1, Math.ceil(totalItems / currentLimit));
  const currentPage = Math.min(requestedPage, totalPages);

  const questionsData = await prisma.question.findMany({
    where: { bankId: resolvedParams.id },
    orderBy: { createdAt: "desc" },
    skip: (currentPage - 1) * currentLimit,
    take: currentLimit,
  });

  // Las respuestas correctas SOLO viajan al navegador del owner
  const sanitizedQuestions = questionsData.map((q) => ({
    ...q,
    answers: isOwner ? q.answers : [],
  }));

  // ---------- Bloques reutilizables ----------
  const identity = (
    <div className="px-5 py-4 border-b border-slate-200 flex-shrink-0">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-bold font-mono tracking-widest text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 uppercase">
          Banco Activo
        </span>
        <span
          className={`text-[10px] font-bold font-mono tracking-widest px-2 py-0.5 rounded border uppercase flex items-center gap-1 ${
            bankInfo.isPublic
              ? "text-emerald-800 bg-emerald-50 border-emerald-200"
              : "text-slate-500 bg-slate-100 border-slate-200"
          }`}
        >
          {bankInfo.isPublic ? <Globe size={10} /> : <Lock size={10} />}
          {bankInfo.isPublic ? "Público" : "Privado"}
        </span>
      </div>
      <h1 className="text-xl font-bold text-slate-900 mt-2 tracking-tight leading-tight break-words">
        {bankInfo.title}
      </h1>
      <p className="text-slate-400 text-xs font-mono mt-1 uppercase break-all">
        ID: {bankInfo.id}
      </p>
    </div>
  );

  const reviewSection = (
    <ReviewSection
      reviews={bankInfo.reviews}
      allowReviews={bankInfo.allowReviews}
      bankId={bankInfo.id}
      isOwner={isOwner}
      hasSession={isRegistered}
      userAlreadyReviewed={!!userExistingReview}
      currentUserId={currentUserId}
    />
  );

  const questionList = (
    <>
      {sanitizedQuestions.map((question, index) => (
        <QuestionItem
          key={question.id}
          question={question}
          bankId={bankInfo.id}
          index={(currentPage - 1) * currentLimit + index}
          total={totalItems}
          isOwner={isOwner}
        />
      ))}

      {totalItems === 0 && (
        <div className="text-center py-12 bg-white border border-dashed border-slate-200 rounded-lg">
          <p className="text-xs text-slate-400 font-medium">
            {isOwner
              ? "Aún no hay preguntas. Usa la pestaña «Nuevo ítem» para agregar la primera."
              : "Este banco de preguntas no contiene reactivos disponibles."}
          </p>
        </div>
      )}
    </>
  );

  const pagination = totalItems > 0 && (
    <BankPagination
      totalPages={totalPages}
      currentPage={currentPage}
      totalItems={totalItems}
      currentLimit={currentLimit}
    />
  );

  const listHeader = (
    <div className="flex justify-between items-baseline px-5 py-4 border-b border-slate-200 flex-shrink-0 bg-white">
      <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
        Ítems Registrados
      </h3>
      <span className="text-xs font-mono text-slate-400">
        {totalItems} {totalItems === 1 ? "Pregunta" : "Preguntas"}
      </span>
    </div>
  );

  return (
    <main className="min-h-screen bg-slate-50 font-sans">
      {/* HEADER GLOBAL */}
      <header className="bg-white border-b border-slate-200 h-16 flex items-center px-6 sticky top-0 z-20 shadow-sm">
        <div className="max-w-[1600px] w-full mx-auto flex justify-between items-center">
          <Link
            href="/"
            className="text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-900 flex items-center gap-1 group transition-colors"
          >
            <ChevronLeft
              size={16}
              className="group-hover:-translate-x-0.5 transition-transform"
            />{" "}
            Volver al Tablero
          </Link>

          <StartQuizButton
            bankId={bankInfo.id}
            hasSession={hasSession}
            hasActiveSession={!!activeSession}
            disabled={totalItems === 0}
          />
        </div>
      </header>

      {isOwner ? (
        /* ===== OWNER: dos ventanas, cada una con su propio scroll en desktop ===== */
        <div className="lg:h-[calc(100dvh-4rem)] lg:overflow-hidden">
          <div className="max-w-[1600px] mx-auto w-full p-4 md:p-6 grid grid-cols-1 gap-4 lg:h-full lg:grid-rows-1 lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)]">
            {/* VENTANA IZQUIERDA: tabs */}
            <aside className="flex flex-col bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden lg:min-h-0">
              {identity}
              <OwnerTabs
                reviewCount={bankInfo.reviews.length}
                newItem={
                  <div className="p-4">
                    <QuestionForm bankId={bankInfo.id} />
                  </div>
                }
                settings={
                  <div className="p-4 space-y-6">
                    <BankSettingsForm
                      bankId={bankInfo.id}
                      initialIsPublic={bankInfo.isPublic}
                      initialAllowReviews={bankInfo.allowReviews}
                      initialMaxAttempts={bankInfo.maxAttempts}
                      initialAllowRevealKey={bankInfo.allowRevealKey}
                      initialTimeLimit={bankInfo.timeLimit}
                    />
                    <div className="border border-rose-200 bg-rose-50/40 rounded-lg p-4 space-y-3">
                      <h3 className="text-xs font-bold text-rose-700 uppercase tracking-wider">
                        Zona de peligro
                      </h3>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Eliminar el banco borra también sus preguntas, reseñas e
                        intentos. No se puede deshacer.
                      </p>
                      <DeleteBankButton bankId={bankInfo.id} />
                    </div>
                  </div>
                }
                reviews={reviewSection}
              />
            </aside>

            {/* VENTANA DERECHA: lista de ítems */}
            <section className="flex flex-col bg-slate-50 border border-slate-200 rounded-lg shadow-sm overflow-hidden lg:min-h-0">
              {listHeader}
              <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto p-4 md:p-6">
                {questionList}
              </div>
              {pagination && (
                <div className="flex-shrink-0 border-t border-slate-200 bg-white p-3">
                  {pagination}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* ===== VISITANTE / INVITADO: columna única con scroll de página ===== */
        <div className="max-w-4xl mx-auto px-4 md:px-6 py-8 space-y-8">
          <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
            {identity}
            <div className="p-6">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">
                Parámetros de Evaluación
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-100 rounded-md">
                  <Clock className="text-blue-900" size={18} />
                  <div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Tiempo Límite
                    </p>
                    <p className="text-sm font-semibold text-slate-700">
                      {bankInfo.timeLimit > 0
                        ? `${bankInfo.timeLimit} minutos`
                        : "Ilimitado"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-100 rounded-md">
                  <Target className="text-blue-900" size={18} />
                  <div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Intentos
                    </p>
                    <p className="text-sm font-semibold text-slate-700">
                      {bankInfo.maxAttempts > 0 ? bankInfo.maxAttempts : "Infinitos"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-100 rounded-md">
                  <Eye className="text-blue-900" size={18} />
                  <div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Clave Correcta
                    </p>
                    <p className="text-sm font-semibold text-slate-700">
                      {bankInfo.allowRevealKey ? "Visible al final" : "Oculta"}
                    </p>
                  </div>
                </div>
              </div>
              {!hasSession && (
                <p className="mt-4 text-xs text-slate-500 leading-relaxed">
                  No necesitas cuenta: al iniciar el cuestionario se crea un
                  usuario temporal para registrar tu resultado.
                </p>
              )}
            </div>
          </div>

          {reviewSection}

          <section className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              {listHeader}
            </div>
            {pagination}
            <div className="pt-2">{questionList}</div>
          </section>
        </div>
      )}
    </main>
  );
}
