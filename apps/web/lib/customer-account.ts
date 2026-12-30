export type CustomerAccount = {
  username: string;
  fullName: string;
  mobile: string;
};

export const LOGIN_PATTERN = "^[a-zA-Z][a-zA-Z0-9_]{3,23}$";
export const ACCOUNT_HEADER = "x-honeyglow-customer";
export function accountHeaders(username: string) {
  return { [ACCOUNT_HEADER]: username };
}
