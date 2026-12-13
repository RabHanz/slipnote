/**
 * Brand colours for the places CSS can't reach: the web manifest, the
 * generated icons and the native app shells. They mirror the @theme tokens in
 * app/globals.css (a test keeps them equal), so a rebrand is: change the
 * tokens there and here, swap public/slipnote-mark.svg, run `npm run icons`.
 */
export const brand = {
  name: "Slipnote",
  paper: "#f1ece2", // --color-background
  ink: "#1b1a17", // --color-foreground
  accent: "#d5431f", // --color-accent
} as const;
