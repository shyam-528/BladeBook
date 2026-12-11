import { createCn } from "cn/config";

/**
 * Tailwind class merge configured with the HoneyGlow type scale.
 *
 * The default merge treats every unknown `text-*` token as a colour, so a
 * custom font-size token such as `text-body` silently drops a colour class
 * like `text-primary-foreground` (the primary button then inherited Cream
 * text on Brass at 2.51:1). Registering the tokens below as font sizes keeps
 * font-size and colour utilities in separate conflict groups, so both apply.
 */
export const cn = createCn({
  extend: {
    theme: {
      text: ["caption", "small", "label", "body", "h3", "h2", "h1", "display"],
    },
  },
});
