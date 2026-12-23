/**
 * Shared state for the staff sign-in form.
 *
 * Kept outside the "use server" action module: a client component can only
 * import server references from such a module, so the initial state object
 * would arrive as a proxy instead of the plain object.
 */
export type SignInError = "invalid" | "validation" | "unavailable" | "rate_limited";

export interface SignInState {
  error: SignInError | null;
  fieldErrors?: {
    email?: boolean;
    password?: boolean;
  };
}

export const initialSignInState: SignInState = { error: null };
