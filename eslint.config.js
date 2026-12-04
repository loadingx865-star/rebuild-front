import pluginVue from 'eslint-plugin-vue'
import vueTsEslintConfig from '@vue/eslint-config-typescript'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'

export default [
  {
    name: 'app/files-to-lint',
    files: ['**/*.{ts,tsx,vue}'],
  },
  {
    name: 'app/files-to-ignore',
    ignores: [
      '**/dist/**',
      // 并发会话同工作树时，验收需要一份**独立且不可变**的产物（`DIST_DIR=dist-verify`）。
      // 构建产物不参与 lint，否则 1 万+ 条压缩代码报错会淹掉真实问题。
      '**/dist-verify/**',
      // 本地临时构建/探针区（`.scratch/` 已在 .gitignore 里）。Agent 常把「改动前基线构建」
      // 放这里做逐文件对比（如 reviewed-chunk-parity --before=.scratch/xxx-dist）；
      // 不过滤的话压缩产物会贡献 1 万+ 条报错，把真实问题淹掉（实测：3 个基线产物 = 31263 errors）。
      '**/.scratch/**',
      '**/node_modules/**',
      '**/deploy-package*/**',
      'src/vendor/**',
      '**/dist-package/**',
      '**/.codex/**',
      '**/.agents/**',
      '**/archive/**',
    ],
  },
  ...vueTsEslintConfig(),
  ...pluginVue.configs['flat/recommended'],
  {
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'vue/multi-word-component-names': 'off',
      'vue/no-v-html': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  skipFormatting,
]
