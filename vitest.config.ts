import { defineConfig } from 'vitest/config';

const suite = (name: 'unit' | 'integration') => ({
  test: { name, include: [`{packages,apps}/*/test/${name}/**/*.test.ts`] },
});

export default defineConfig({ test: { projects: [suite('unit'), suite('integration')] } });
