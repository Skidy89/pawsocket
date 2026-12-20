import js from "@eslint/js";
import globals from "globals";
import babelParser from "@babel/eslint-parser";
import unicorn from "eslint-plugin-unicorn";
import promise from "eslint-plugin-promise";
const aotSyntax = [
  {
    selector: "UnaryExpression[operator='delete']",
    message: "changed-shape: assign undefined, or use a Map.",
  },
  {
    selector:
      "CallExpression[callee.object.name='Object'][callee.property.name=/^(assign|defineProperty|defineProperties|setPrototypeOf)$/]",
    message: "changed-shape: assign each property by name.",
  },
  {
    selector: "ObjectExpression > Property[kind=/^(get|set)$/]",
    message: "changed-shape: use a method or a class.",
  },
  {
    selector:
      "AssignmentExpression > MemberExpression.left[computed=true][property.type!=/Literal$/]",
    message: "computed-name: use a Map, or push() for arrays.",
  },
  {
    selector:
      "CallExpression > MemberExpression.callee[computed=true][property.type!=/Literal$/]",
    message: "computed-name: call the method by name, or use a switch.",
  },
  {
    selector:
      "ObjectExpression:not(Property[key.name='attrs'] > ObjectExpression) > SpreadElement",
    message: "checked-keys: name the properties instead of spreading.",
  },
  {
    selector: "CallExpression[callee.property.name='bind']",
    message: "bound-function: use an arrow function.",
  },
  {
    selector: "ImportExpression[source.type!='Literal']",
    message: "dynamic-import: the path must be a constant.",
  },
  {
    selector:
      "ClassDeclaration[superClass.name=/^(Array|Map|Set|Promise|Uint8Array|Buffer)$/]",
    message: "inheritance: hold the built-in object in a field.",
  },
  {
    selector: "TSAnyKeyword",
    message: "unknown type: use unknown and validate, or write the type.",
  },
  {
    selector:
      "CallExpression[callee.object.name='JSON'][callee.property.name='parse'] > CallExpression[callee.object.name='JSON'][callee.property.name='stringify']",
    message: "builtin-result: copy the fields by name.",
  },
];
const loops =
  ":matches(ForStatement, ForOfStatement, ForInStatement, WhileStatement, DoWhileStatement)";
const loopSyntax = [
  {
    selector: "ForInStatement",
    message: "for...in walks the prototype chain: use a Map or for...of.",
  },
  {
    selector: `${loops} > BlockStatement NewExpression[callee.name=/^(RegExp|TextEncoder|TextDecoder)$/]`,
    message: "Create it once, outside the loop.",
  },
  {
    selector: `${loops} AssignmentExpression > ArrayExpression.right > SpreadElement`,
    message: "Copies the whole array on every iteration: use push().",
  },
];

const optimizationRules = {
  "no-restricted-syntax": ["error", ...aotSyntax, ...loopSyntax],
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-new-func": "error",
  "no-extend-native": "error",
  "no-caller": "error",
  "prefer-rest-params": "error",
  "no-await-in-loop": "error",
  "no-loop-func": "error",
  "unicorn/no-for-each": "error",
  "unicorn/no-array-reduce": "error",
  "unicorn/no-array-concat-in-loop": "error",
  "unicorn/no-array-front-mutation": "error",
  "no-useless-call": "error",
  "no-useless-concat": "error",
  "no-useless-constructor": "error",
  "no-extra-bind": "error",
  "no-new-wrappers": "error",
  "no-array-constructor": "error",
  "prefer-regex-literals": "error",
  "unicorn/consistent-function-scoping": "error",
  "unicorn/no-new-array": "error",
  "unicorn/no-unnecessary-array-flat-depth": "error",
  "unicorn/no-unnecessary-array-flat-map": "error",
  "unicorn/no-useless-collection-argument": "error",
  "unicorn/no-useless-iterator-to-array": "error",
  "unicorn/no-useless-promise-resolve-reject": "error",
  "unicorn/no-useless-spread": "error",
  "unicorn/no-unnecessary-await": "error",
  "unicorn/prefer-single-array-predicate": "error",
  "unicorn/prefer-single-call": "error",
  "unicorn/prefer-array-find": "error",
  "unicorn/prefer-array-flat-map": "error",
  "unicorn/prefer-array-index-of": "error",
  "unicorn/prefer-array-some": "error",
  "unicorn/prefer-date-now": "error",
  "unicorn/prefer-includes": "error",
  "unicorn/prefer-math-trunc": "error",
  "unicorn/prefer-regexp-test": "error",
  "unicorn/prefer-set-has": "error",
  "unicorn/prefer-set-size": "error",
  "unicorn/prefer-string-slice": "error",
  "unicorn/prefer-string-starts-ends-with": "error",
};

const correctnessRules = {
  "no-undef": "off",
  "no-unused-vars": "off",
  "no-redeclare": "off",
  "no-dupe-class-members": "off",

  "no-var": "error",
  "prefer-const": "error",
  "no-console": "error",
  "promise/catch-or-return": "error",
  "promise/always-return": "error",
};

export default [
  {
    ignores: [
      "dist/**",
      "out/**",
      "coverage/**",
      "WAProto/**",
      "AuthProto/**",
      "proto-extract/**",
      ".wa-diff/**",
      "tests/**/fixtures/**",
    ],
  },
  {
    files: ["src/**/*.{ts,mts,cts}"],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        sourceType: "module",
        babelOptions: {
          plugins: ["@babel/plugin-syntax-typescript"],
        },
      },
      globals: globals.node,
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { unicorn, promise },
    rules: {
      ...js.configs.recommended.rules,
      ...correctnessRules,
      ...optimizationRules,
    },
  },
  {
    files: [
      "src/Socket/messages/decrypt.ts",
      "src/Socket/notifications/handler.ts",
      "src/Socket/usync/client.ts",
    ],
    rules: { "no-await-in-loop": "off" },
  },
  {
    files: ["src/Socket/notifications/parse.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...aotSyntax.filter(
          ({ message }) => !message.startsWith("checked-keys"),
        ),
        ...loopSyntax,
      ],
    },
  },
  {
    files: ["src/logger/**"],
    rules: { "no-console": "off" },
  },
];
