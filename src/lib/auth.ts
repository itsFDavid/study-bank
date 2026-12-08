import { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import { checkLimit, guestLimiter } from "./ratelimit";
import { getClientIp } from "./get-ip";

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    }),
    // Usuario temporal: se crea un registro único al iniciar un cuestionario
    // en un banco público, sin pedir credenciales.
    CredentialsProvider({
      id: "guest",
      name: "Invitado",
      credentials: {},
      async authorize() {
        try {
          const ip = await getClientIp();
          const allowed = await checkLimit(guestLimiter, ip);
          if (!allowed) {
            console.warn("[guest] rate limit alcanzado para IP:", ip);
            return null;
          }

          const suffix = randomBytes(3).toString("hex").toUpperCase();
          const guest = await prisma.user.create({
            data: { name: `Invitado-${suffix}`, isGuest: true },
            select: { id: true, name: true },
          });
          return { id: guest.id, name: guest.name, email: null, image: null, isGuest: true };
        } catch (error) {
          // Sin este log, un fallo (p. ej. migración pendiente) solo se ve como "no se pudo crear la sesión"
          console.error("[guest] No se pudo crear el usuario temporal:", error);
          return null;
        }
      },
    }),
  ],
  callbacks: {
    // Sincroniza el usuario con PostgreSQL al loguearse con Google
    async signIn({ user, account }) {
      if (account?.provider === "google" && user.email) {
        try {
          await prisma.user.upsert({
            where: { email: user.email },
            update: { name: user.name, image: user.image },
            create: {
              id: user.id,
              email: user.email,
              name: user.name,
              image: user.image,
            },
          });
          return true;
        } catch (error) {
          console.error("Error sincronizando usuario en SignIn:", error);
          return false;
        }
      }
      return true;
    },
    // Inyecta el ID de la base de datos y el flag de invitado en el JWT
    async jwt({ token, user, account }) {
      if (user) {
        if (account?.provider === "google" && user.email) {
          const dbUser = await prisma.user.findUnique({
            where: { email: user.email },
            select: { id: true },
          });
          if (dbUser) {
            token.id = dbUser.id;
            token.isGuest = false;
          }
        } else {
          token.id = user.id;
          token.isGuest = Boolean(user.isGuest);
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (token && session.user) {
        session.user.id = token.id as string;
        session.user.isGuest = Boolean(token.isGuest);
      }
      return session;
    },
  },
  pages: {
    signIn: "/",
  },
  session: {
    strategy: "jwt",
  },
};
