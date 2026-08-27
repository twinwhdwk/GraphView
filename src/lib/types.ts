export type ContentSource = 'wiki' | 'source' | 'raw';

export interface GraphNode {
	id: string;
	label: string;
	tags: string[];
	path: string;
	exists: boolean;
	linkCount: number;
}

export interface GraphLink {
	source: string;
	target: string;
}

export interface GraphData {
	nodes: GraphNode[];
	links: GraphLink[];
}

export interface SearchResult {
	id: string;
	source: ContentSource;
	path: string;
	title: string;
	snippet: string;
	score: number;
}
