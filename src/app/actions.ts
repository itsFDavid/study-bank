"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { attemptLimiter, checkLimit, mutationLimiter, progressLimiter } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/get-ip";
import { isPastDeadline } from "@/lib/quiz";
import { readAnswers } from "@/lib/quiz-session";
import { Prisma } from "@prisma/client";

// =====================================================
// TIPOS DE RETORNO
// =====================================================
type ActionSuccess = { success: true };

type ActionError = {
  success: false;
  error: string;
  details?: Record<string, string[] | undefined> | string;
};

type ActionResult = ActionSuccess | ActionError;

/** Resultado por pregunta; `key` solo viaja si la respuesta fue incorrecta y el autor permite ver la clave. */
export type QuestionResult = { correct: boolean; key?: string[] };

export type AttemptResult =
  | {
      success: true;
      score: number;
      correctCount: number;
      totalQ: number;
      answeredQ: number;
      /** Número de este intento (incluye el actual) y tope del banco (0 = sin límite). */
      attemptNumber: number;
      maxAttempts: number;
      /** Respuestas que el servidor usó para calificar (pueden diferir de las del cliente si venció el tiempo). */
      answers: Record<string, string[]>;
      results: Record<string, QuestionResult>;
    }
  | ActionError;

// =====================================================
// ESQUEMAS DE VALIDACIÓN (ZOD)
// =====================================================
const questionSchema = z
  .object({
    bankId: z.string().min(1, "Bank ID required"),
    question: z.string().trim().min(10, "Question must be at least 10 characters").max(2000),
    options: z.array(z.string().trim().min(1, "Option content cannot be empty").max(1000)).min(2).max(10),
    correctIndices: z.array(z.number().int().min(0)).min(1, "Selecciona al menos una respuesta correcta"),
  })
  .refine((v) => v.correctIndices.every((i) => i < v.options.length), {
    message: "Una respuesta correcta apunta a una opción inexistente",
    path: ["correctIndices"],
  });

const bankTitleSchema = z.string().trim().min(3, "Title must be at least 3 characters").max(120);

const bankSettingsSchema = z.object({
  isPublic: z.boolean().default(false),
  allowReviews: z.boolean().default(true),
  allowRevealKey: z.boolean().default(true),
  timeLimit: z.number().int().min(0).max(300).default(0),
  maxAttempts: z.number().int().min(0).max(100).default(0),
});

const answersSchema = z.record(z.string(), z.array(z.string().max(1000)).max(10));

const submitSchema = z.object({
  sessionId: z.string().min(1),
  answers: answersSchema,
});

const progressSchema = z.object({
  sessionId: z.string().min(1),
  answers: answersSchema,
  currentIndex: z.number().int().min(0).max(1000),
});

// =====================================================
// HELPERS
// =====================================================

/** Cualquier sesión (Google o invitado). Para resolver cuestionarios. */
async function requireAnyUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new Error("UNAUTHORIZED: Debes iniciar un cuestionario o iniciar sesión primero.");
  }
  return user;
}

/** Solo cuenta de Google (no invitados) + rate limit de mutaciones (una sola vez por acción). */
async function requireRegisteredUser(): Promise<string> {
  const user = await requireAnyUser();
  if (user.isGuest) {
    throw new Error("UNAUTHORIZED: Los invitados no pueden realizar esta acción. Inicia sesión con Google.");
  }
  const ip = await getClientIp();
  const allowed = await checkLimit(mutationLimiter, `${user.id}:${ip}`);
  if (!allowed) {
    throw new Error("Demasiadas operaciones. Intenta en unos segundos.");
  }
  return user.id;
}

function handleActionError(error: unknown): ActionError {
  if (error instanceof z.ZodError) {
    const messages = (error.issues ?? [])
      .map((e) => `${e.path.join(".") || "campo"}: ${e.message}`)
      .join(" · ");
    return { success: false, error: messages, details: error.flatten().fieldErrors };
  }
  if (error instanceof Error) {
    return { success: false, error: error.message };
  }
  return { success: false, error: "Ocurrió un error desconocido en el servidor." };
}

/**
 * Lee el formulario de pregunta. Las opciones vacías se descartan y los índices
 * correctos se reasignan a la nueva posición (antes se desfasaban si había una
 * opción vacía en medio).
 */
function parseQuestionForm(formData: FormData) {
  const rawOptions = formData.getAll("options").map((o) => o.toString());
  const rawCorrect = formData.getAll("correctIndices").map((i) => Number(i));

  const kept = rawOptions
    .map((text, originalIndex) => ({ text: text.trim(), originalIndex }))
    .filter((o) => o.text !== "");
  const remap = new Map(kept.map((o, newIndex) => [o.originalIndex, newIndex]));

  return questionSchema.parse({
    bankId: formData.get("bankId")?.toString() || "",
    question: formData.get("question")?.toString() || "",
    options: kept.map((o) => o.text),
    correctIndices: rawCorrect
      .map((i) => remap.get(i))
      .filter((i): i is number => i !== undefined),
  });
}

// =====================================================
// QUESTION ACTIONS
// =====================================================
export async function addQuestion(formData: FormData): Promise<ActionResult> {
  try {
    const userId = await requireRegisteredUser();
    const validated = parseQuestionForm(formData);

    const bank = await prisma.bank.findUnique({
      where: { id: validated.bankId },
      select: { userId: true },
    });
    if (!bank || bank.userId !== userId) {
      return { success: false, error: "FORBIDDEN: No tienes permisos para añadir preguntas a este banco." };
    }

    await prisma.question.create({
      data: {
        questionText: validated.question,
        answers: validated.correctIndices.map((i) => validated.options[i]),
        options: validated.options,
        bankId: validated.bankId,
      },
    });

    revalidatePath(`/bank/${validated.bankId}`);
    return { success: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function updateQuestion(formData: FormData): Promise<ActionResult> {
  try {
    const userId = await requireRegisteredUser();
    const questionId = formData.get("questionId")?.toString() || "";
    const validated = parseQuestionForm(formData);

    const current = await prisma.question.findUnique({
      where: { id: questionId },
      select: { bankId: true, bank: { select: { userId: true } } },
    });
    if (!current || current.bank.userId !== userId) {
      return { success: false, error: "FORBIDDEN: No eres el propietario de este contenido." };
    }

    await prisma.question.update({
      where: { id: questionId },
      data: {
        questionText: validated.question,
        options: validated.options,
        answers: validated.correctIndices.map((i) => validated.options[i]),
      },
    });

    revalidatePath(`/bank/${current.bankId}`);
    return { success: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function deleteQuestion(questionId: string, bankId: string): Promise<ActionResult> {
  try {
    const userId = await requireRegisteredUser();

    const question = await prisma.question.findUnique({
      where: { id: questionId },
      select: { bankId: true, bank: { select: { userId: true } } },
    });
    if (!question || question.bank.userId !== userId) {
      return { success: false, error: "FORBIDDEN: Acción no permitida." };
    }

    await prisma.question.delete({ where: { id: questionId } });
    revalidatePath(`/bank/${question.bankId || bankId}`);
    return { success: true };
  } catch (error) {
    return handleActionError(error);
  }
}

// =====================================================
// BANK ACTIONS
// =====================================================
export async function createBank(title: string): Promise<ActionResult> {
  try {
    const userId = await requireRegisteredUser();
    const validTitle = bankTitleSchema.parse(title);

    await prisma.bank.create({
      data: { title: validTitle, userId, isPublic: false },
    });

    revalidatePath("/");
    return { success: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function deleteBank(bankId: string): Promise<ActionResult> {
  try {
    const userId = await requireRegisteredUser();

    const bank = await prisma.bank.findUnique({ where: { id: bankId }, select: { userId: true } });
    if (!bank || bank.userId !== userId) {
      return { success: false, error: "FORBIDDEN: No puedes eliminar este banco." };
    }

    await prisma.bank.delete({ where: { id: bankId } });
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function updateBank(bankId: string, formData: FormData): Promise<ActionResult> {
  try {
    const userId = await requireRegisteredUser();

    const bank = await prisma.bank.findUnique({ where: { id: bankId }, select: { userId: true } });
    if (!bank || bank.userId !== userId) {
      return { success: false, error: "FORBIDDEN: No puedes modificar este banco." };
    }

    const validated = bankSettingsSchema.parse({
      isPublic: formData.get("isPublic") === "true",
      allowReviews: formData.get("allowReviews") === "true",
      allowRevealKey: formData.get("allowRevealKey") === "true",
      timeLimit: Number(formData.get("timeLimit") || 0),
      maxAttempts: Number(formData.get("maxAttempts") || 0),
    });

    await prisma.bank.update({ where: { id: bankId }, data: validated });

    revalidatePath("/");
    revalidatePath(`/bank/${bankId}`);
    return { success: true };
  } catch (error) {
    console.error("Error updating bank:", error);
    return handleActionError(error);
  }
}

// =====================================================
// ATTEMPTS — el servidor controla el intento, el tiempo y la calificación
// =====================================================

/**
 * Guarda el avance del intento en curso (respuestas + pregunta actual).
 * Permite retomar tras recargar. Si el tiempo ya venció no guarda nada.
 */
export async function saveProgress(
  sessionId: string,
  answers: Record<string, string[]>,
  currentIndex: number,
): Promise<ActionResult> {
  try {
    const user = await requireAnyUser();
    const allowed = await checkLimit(progressLimiter, user.id);
    if (!allowed) return { success: false, error: "Demasiados guardados. Espera un momento." };

    const input = progressSchema.parse({ sessionId, answers, currentIndex });

    const session = await prisma.quizSession.findUnique({
      where: { id: input.sessionId },
      select: { userId: true, questionIds: true, expiresAt: true },
    });
    if (!session || session.userId !== user.id) {
      return { success: false, error: "Intento no encontrado." };
    }
    if (isPastDeadline(session.expiresAt)) {
      return { success: false, error: "El tiempo de este intento terminó." };
    }

    // Solo se guardan respuestas de preguntas que pertenecen a este intento
    const valid = new Set(session.questionIds);
    const clean: Record<string, string[]> = {};
    for (const [id, given] of Object.entries(input.answers)) {
      if (valid.has(id)) clean[id] = given;
    }

    await prisma.quizSession.update({
      where: { id: input.sessionId },
      data: {
        answers: clean as Prisma.InputJsonObject,
        currentIndex: Math.min(input.currentIndex, Math.max(0, session.questionIds.length - 1)),
      },
    });

    return { success: true };
  } catch (error) {
    return handleActionError(error);
  }
}

/**
 * Cierra el intento en curso: califica en el servidor, registra el Attempt y
 * elimina la sesión. Si el tiempo ya venció (con margen), ignora lo que envía el
 * cliente y califica el último progreso guardado.
 */
export async function submitAttempt(
  sessionId: string,
  answers: Record<string, string[]>,
): Promise<AttemptResult> {
  try {
    const user = await requireAnyUser();

    const ip = await getClientIp();
    const allowed = await checkLimit(attemptLimiter, `${user.id}:${ip}`);
    if (!allowed) {
      return { success: false, error: "Demasiados intentos registrados. Intenta más tarde." };
    }

    const input = submitSchema.parse({ sessionId, answers });

    const session = await prisma.quizSession.findUnique({
      where: { id: input.sessionId },
      select: {
        id: true,
        userId: true,
        bankId: true,
        questionIds: true,
        answers: true,
        expiresAt: true,
        bank: { select: { isPublic: true, userId: true, allowRevealKey: true, maxAttempts: true } },
      },
    });
    if (!session || session.userId !== user.id) {
      return {
        success: false,
        error: "Este intento ya fue enviado o ya no existe. Vuelve al banco para iniciar uno nuevo.",
      };
    }

    if (!session.bank.isPublic && session.bank.userId !== user.id) {
      return { success: false, error: "FORBIDDEN: Este banco es privado." };
    }

    // Tiempo agotado: manda el progreso guardado en el servidor, no lo del cliente
    const effective = isPastDeadline(session.expiresAt)
      ? readAnswers(session.answers)
      : input.answers;

    const questions = await prisma.question.findMany({
      where: { id: { in: session.questionIds }, bankId: session.bankId },
      select: { id: true, options: true, answers: true },
    });
    if (questions.length === 0) {
      await prisma.quizSession.deleteMany({ where: { id: session.id } });
      return { success: false, error: "Las preguntas de este intento ya no existen." };
    }

    const results: Record<string, QuestionResult> = {};
    const gradedAnswers: Record<string, string[]> = {};
    let correctCount = 0;
    let answeredQ = 0;

    for (const q of questions) {
      // Solo cuentan las opciones que existen en la pregunta
      const given = [...new Set((effective[q.id] ?? []).filter((a) => q.options.includes(a)))];
      gradedAnswers[q.id] = given;
      if (given.length > 0) answeredQ++;

      const correct = given.length === q.answers.length && given.every((a) => q.answers.includes(a));
      if (correct) correctCount++;

      results[q.id] = correct
        ? { correct: true }
        : { correct: false, ...(session.bank.allowRevealKey ? { key: q.answers } : {}) };
    }

    const totalQ = questions.length;
    const score = Math.round((correctCount / totalQ) * 100);

    // Atómico: si dos envíos llegan a la vez, solo uno borra la sesión y registra el intento
    await prisma.$transaction([
      prisma.attempt.create({
        data: { userId: user.id, bankId: session.bankId, score, totalQ, answeredQ },
      }),
      prisma.quizSession.delete({ where: { id: session.id } }),
    ]);

    const attemptNumber = await prisma.attempt.count({
      where: { userId: user.id, bankId: session.bankId },
    });

    return {
      success: true,
      score,
      correctCount,
      totalQ,
      answeredQ,
      attemptNumber,
      maxAttempts: session.bank.maxAttempts,
      answers: gradedAnswers,
      results,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return { success: false, error: "Este intento ya fue enviado." };
    }
    return handleActionError(error);
  }
}
