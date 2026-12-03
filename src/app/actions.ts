"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { attemptLimiter, checkLimit, mutationLimiter } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/get-ip";
import { QUIZ_SIZE } from "@/lib/quiz";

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

const attemptSchema = z.object({
  bankId: z.string().min(1),
  questionIds: z.array(z.string().min(1)).min(1).max(QUIZ_SIZE),
  answers: z.record(z.string(), z.array(z.string().max(1000)).max(10)),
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
// ATTEMPTS — la calificación ocurre en el servidor
// =====================================================
/**
 * Recibe SOLO lo que respondió la persona y califica contra la BD.
 * El cliente nunca conoce las respuestas correctas antes de enviar.
 */
export async function submitAttempt(
  bankId: string,
  questionIds: string[],
  answers: Record<string, string[]>,
): Promise<AttemptResult> {
  try {
    const user = await requireAnyUser();

    const ip = await getClientIp();
    const allowed = await checkLimit(attemptLimiter, `${user.id}:${ip}`);
    if (!allowed) {
      return { success: false, error: "Demasiados intentos registrados. Intenta más tarde." };
    }

    const input = attemptSchema.parse({ bankId, questionIds, answers });

    const bank = await prisma.bank.findUnique({
      where: { id: input.bankId },
      select: {
        isPublic: true,
        userId: true,
        maxAttempts: true,
        allowRevealKey: true,
        _count: { select: { questions: true } },
      },
    });
    if (!bank) return { success: false, error: "Banco no encontrado." };

    // Misma regla de acceso que la página del quiz
    if (!bank.isPublic && bank.userId !== user.id) {
      return { success: false, error: "FORBIDDEN: Este banco es privado." };
    }

    // El invitado pudo ser eliminado por la limpieza periódica
    const dbUser = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true } });
    if (!dbUser) {
      return { success: false, error: "Tu sesión temporal expiró. Vuelve al banco e inicia el cuestionario otra vez." };
    }

    if (bank.maxAttempts > 0) {
      const previous = await prisma.attempt.count({ where: { bankId: input.bankId, userId: user.id } });
      if (previous >= bank.maxAttempts) {
        return { success: false, error: "Has alcanzado el límite de intentos para este banco." };
      }
    }

    // El simulacro debe cubrir todas sus preguntas: evita enviar solo las que se adivinaron
    const ids = [...new Set(input.questionIds)];
    if (ids.length !== input.questionIds.length || ids.length < Math.min(QUIZ_SIZE, bank._count.questions)) {
      return { success: false, error: "El cuestionario enviado está incompleto. Reinícialo e inténtalo de nuevo." };
    }

    const questions = await prisma.question.findMany({
      where: { id: { in: ids }, bankId: input.bankId },
      select: { id: true, options: true, answers: true },
    });
    if (questions.length !== ids.length) {
      return { success: false, error: "El banco cambió mientras respondías. Reinicia el cuestionario." };
    }

    const results: Record<string, QuestionResult> = {};
    let correctCount = 0;
    let answeredQ = 0;

    for (const q of questions) {
      // Solo cuentan las opciones que existen en la pregunta
      const given = [...new Set((input.answers[q.id] ?? []).filter((a) => q.options.includes(a)))];
      if (given.length > 0) answeredQ++;

      const correct = given.length === q.answers.length && given.every((a) => q.answers.includes(a));
      if (correct) correctCount++;

      results[q.id] = correct
        ? { correct: true }
        : { correct: false, ...(bank.allowRevealKey ? { key: q.answers } : {}) };
    }

    const totalQ = questions.length;
    const score = Math.round((correctCount / totalQ) * 100);

    await prisma.attempt.create({
      data: { userId: user.id, bankId: input.bankId, score, totalQ, answeredQ },
    });

    revalidatePath(`/bank/${input.bankId}`);
    return { success: true, score, correctCount, totalQ, answeredQ, results };
  } catch (error) {
    return handleActionError(error);
  }
}
