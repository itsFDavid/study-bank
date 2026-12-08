import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { QUIZ_SIZE } from "@/lib/quiz";

function shuffle<T>(array: T[]): T[] {
  const out = [...array];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Normaliza el JSON guardado a { [questionId]: string[] } descartando cualquier forma inesperada. */
export function readAnswers(value: Prisma.JsonValue | null | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, v] of Object.entries(value)) {
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[id] = v as string[];
  }
  return out;
}

export function findQuizSession(userId: string, bankId: string) {
  return prisma.quizSession.findUnique({ where: { userId_bankId: { userId, bankId } } });
}

/** Crea el intento en curso: orden fijo y fecha límite calculada en el servidor. */
export async function createQuizSession(params: {
  userId: string;
  bankId: string;
  questionIds: string[];
  timeLimitMinutes: number;
}) {
  const { userId, bankId, questionIds, timeLimitMinutes } = params;
  try {
    return await prisma.quizSession.create({
      data: {
        userId,
        bankId,
        questionIds: shuffle(questionIds).slice(0, QUIZ_SIZE),
        expiresAt: timeLimitMinutes > 0 ? new Date(Date.now() + timeLimitMinutes * 60_000) : null,
      },
    });
  } catch (error) {
    // Dos peticiones simultáneas (p. ej. doble render): gana la primera, la otra reutiliza
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await findQuizSession(userId, bankId);
      if (existing) return existing;
    }
    throw error;
  }
}
