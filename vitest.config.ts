import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';

export default defineConfig({
	plugins: [svelte({ hot: false, compilerOptions: { dev: true } })],
	resolve: {
		conditions: ['browser'],
		alias: {
			'$app/environment': path.resolve('./test-stubs/app-environment.ts'),
			'$app/navigation': path.resolve('./test-stubs/app-navigation.ts'),
			'$app/stores': path.resolve('./test-stubs/app-stores.ts'),
			'$env/dynamic/private': path.resolve('./test-stubs/env-dynamic-private.ts'),
			$lib: path.resolve('./src/lib')
		}
	},
	test: {
		environment: 'jsdom',
		globals: true,
		setupFiles: ['./test-stubs/setup.ts']
	}
});
