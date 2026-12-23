import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * A11 WhatsApp bot session persistence (Phase 7 T1).
 *
 * One row per phone number, keyed by an irreversible phone hash
 * (lib/automation/whatsapp-inbound.ts): the table never stores a raw mobile.
 * `state` is the small conversation state, `context` the JSON scratch space
 * (selected service, offered slots) and `expires_at` makes an abandoned
 * conversation start over at the menu.
 *
 * Service-role only: the table has row-level security enabled with no
 * policies, so only the server reaches it.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export const BOT_SESSION_STATES = ["menu", "book_service", "book_date", "book_slot"] as const;

export type BotSessionState = (typeof BOT_SESSION_STATES)[number];

export interface BotSessionRecord {
  phoneHash: string;
  customerId: string | null;
  state: BotSessionState;
  context: Record<string, unknown>;
  lastInboundAt: string;
  expiresAt: string;
}

type BotSessionRow = {
  phone_hash: string;
  customer_id: string | null;
  state: string;
  context: unknown;
  last_inbound_at: string;
  expires_at: string;
};

const SESSION_COLUMNS = "phone_hash, customer_id, state, context, last_inbound_at, expires_at";

function mapState(value: string): BotSessionState {
  return (BOT_SESSION_STATES as readonly string[]).includes(value)
    ? (value as BotSessionState)
    : "menu";
}

function mapContext(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapSession(row: BotSessionRow): BotSessionRecord {
  return {
    phoneHash: row.phone_hash,
    customerId: row.customer_id,
    state: mapState(row.state),
    context: mapContext(row.context),
    lastInboundAt: row.last_inbound_at,
    expiresAt: row.expires_at,
  };
}

/** The session for one phone hash, or null when the conversation is new. */
export async function findBotSession(
  phoneHash: string,
): Promise<DataResult<BotSessionRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("whatsapp_bot_sessions")
      .select(SESSION_COLUMNS)
      .eq("phone_hash", phoneHash)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapSession(data as BotSessionRow) : null);
  } catch {
    return FAILED;
  }
}

export interface SaveBotSessionInput {
  phoneHash: string;
  customerId: string | null;
  state: BotSessionState;
  context: Record<string, unknown>;
  /** The provider's timestamp of the message that moved the state. */
  lastInboundAt: string;
  expiresAt: string;
}

/** Creates or replaces the one row for this phone hash. */
export async function saveBotSession(input: SaveBotSessionInput): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("whatsapp_bot_sessions").upsert(
      {
        phone_hash: input.phoneHash,
        customer_id: input.customerId,
        state: input.state,
        context: input.context,
        last_inbound_at: input.lastInboundAt,
        expires_at: input.expiresAt,
      },
      { onConflict: "phone_hash" },
    );

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}
