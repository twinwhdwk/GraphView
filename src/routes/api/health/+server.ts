import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * Liveness/readiness endpoint for load balancers, uptime monitors, and
 * container orchestrators (e.g. Kubernetes readinessProbe/livenessProbe,
 * Docker HEALTHCHECK). Intentionally cheap — no file system access, no
 * cache rebuilds — so it can be polled frequently without adding load.
 */
export const GET: RequestHandler = async () => {
	return json({ status: 'ok', uptimeSeconds: Math.floor(process.uptime()) });
};
