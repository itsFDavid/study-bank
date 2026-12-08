import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Los invitados viven lo mismo que su JWT (30 días por defecto de NextAuth)
const GUEST_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Borra usuarios temporales antiguos (sus intentos se eliminan en cascada)
 * y los intentos en curso abandonados.
 * Protegido con CRON_SECRET: Authorization: Bearer <CRON_SECRET>
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { count } = await prisma.user.deleteMany({
    where: { isGuest: true, createdAt: { lt: new Date(Date.now() - GUEST_TTL_MS) } },
  });

  // Intentos en curso abandonados (sin actividad desde hace 30 días)
  const { count: sessions } = await prisma.quizSession.deleteMany({
    where: { updatedAt: { lt: new Date(Date.now() - GUEST_TTL_MS) } },
  });

  return Response.json({ deleted: count, staleSessionsDeleted: sessions });
}
