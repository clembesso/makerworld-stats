import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "data/**", "data-demo/**", "_site/**"] },
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module" },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-console": "error",
      eqeqeq: ["error", "smart"],
    },
  },
  { files: ["public/**/*.js"], languageOptions: { globals: { ...globals.browser } } },
  { files: ["demo/host.js"], languageOptions: { sourceType: "script", globals: { ...globals.browser } } },
  { files: ["demo/build.js"], rules: { "no-console": "off" }, languageOptions: { globals: { ...globals.node } } },
  { files: ["key-helper/**/*.js"], languageOptions: { sourceType: "script", globals: { ...globals.browser, ...globals.webextensions } } },
  { files: ["server/**/*.js", "test/**/*.js", "eslint.config.js"], languageOptions: { globals: { ...globals.node } } },
];
