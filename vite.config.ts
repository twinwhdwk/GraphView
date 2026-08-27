import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { graphSocketDevPlugin } from './realtime/vitePlugin.mjs';

// If you're merging this into an EXISTING vite.config.ts instead of using
// this file as-is: keep your other plugins, just add graphSocketDevPlugin()
// to the array. See realtime/vitePlugin.mjs for details.
export default defineConfig({
	plugins: [sveltekit(), graphSocketDevPlugin()]
});
