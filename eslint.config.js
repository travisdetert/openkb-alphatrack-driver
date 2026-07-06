const js = require('@eslint/js');
const globals = require('globals');

// Flat ESLint config. All source is CommonJS running under Node.
module.exports = [
  // inspector/ is a separate Electron+React app with its own toolchain (electron-vite,
  // TS/JSX, own tsconfig typecheck) — it lints/typechecks itself, not via this config.
  { ignores: ['node_modules/**', 'dist/**', 'inspector/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': ['warn', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrors: 'none',
      }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
];
