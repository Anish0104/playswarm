"use client";

import { createClient, type Session } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.");
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

let pendingSession: Promise<Session> | undefined;

export function ensureAnonSession(): Promise<Session> {
  pendingSession ??= getOrCreateSession().finally(() => {
    pendingSession = undefined;
  });

  return pendingSession;
}

async function getOrCreateSession(): Promise<Session> {
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    throw error;
  }

  if (data.session) {
    return data.session;
  }

  const { data: signIn, error: signInError } = await supabase.auth.signInAnonymously();

  if (signInError) {
    throw signInError;
  }

  if (!signIn.session) {
    throw new Error("Supabase anonymous sign-in returned no session.");
  }

  return signIn.session;
}
