import { EventEmitter } from "node:events";
import { config, log } from "../config.js";
import type { Manifest } from "../manifest.js";
import type { ToolDefinition } from "../protocol.js";
import { Session } from "./session.js";

export interface ExposedTool {
	/** The name the MCP client sees — bare, or place-prefixed when 2+ places are known. */
	exposedName: string;
	placeId: string;
	placeName: string;
	/** Present only while the place is connected. */
	session?: Session;
	tool: ToolDefinition;
	/** Key-sorted JSON of tool, so an unchanged definition compares equal across reconnects. */
	fingerprint: string;
}

interface Contributor {
	placeId: string;
	placeName: string;
	tools: ToolDefinition[];
	/** Distinguishes two Studio windows showing the same place. */
	discriminator: string;
	session?: Session;
}

const MAX_PREFIX = 24;
const REMEMBERED_SHOWN = 3;

function sanitize(placeName: string): string {
	const cleaned = placeName.replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
	return (cleaned || "place").slice(0, MAX_PREFIX);
}

/**
 * Live sessions keyed by sessionId — one per Studio window, so the same place open
 * twice is two sessions — merged with the disk manifest so tools stay listed while
 * their place is closed. Emits "changed" whenever the exposed list shifts.
 */
export class SessionRegistry extends EventEmitter {
	private readonly sessions = new Map<string, Session>();
	private exposed = new Map<string, ExposedTool>();

	constructor(private readonly manifest: Manifest) {
		super();
		this.rebuild();
	}

	get(sessionId: string): Session | undefined {
		return this.sessions.get(sessionId);
	}

	/**
	 * A playtest DataModel hangs off the edit session rather than joining the registry. It runs the
	 * same plugin and knows the same tools, but listing it would advertise every tool a second
	 * time — what it's actually for is being somewhere a call can be sent.
	 *
	 * Returns the client index, 1-based, or 0 for the server peer.
	 */
	attachPeer(peer: Session): number | undefined {
		const plugin = peer.linkId ? this.sessions.get(peer.linkId) : undefined;
		if (!plugin) return undefined;

		if (peer.role === "server") {
			plugin.peers.server = peer;
			// Play Solo is a single DataModel that is both, so it stands in as client 1 too.
			if (peer.alsoClient) plugin.peers.clients.push(peer);
			log(`playtest server attached to ${plugin.placeName}`);
			this.emit("peers", plugin);
			return 0;
		}

		plugin.peers.clients.push(peer);
		const index = plugin.peers.clients.length;
		log(`playtest client ${index} attached to ${plugin.placeName}`);
		this.emit("peers", plugin);
		return index;
	}

	/** Resolves true once the playtest's server and `players` clients have all attached, false on timeout. */
	waitForPeers(plugin: Session, players: number, timeoutMs: number): Promise<boolean> {
		const ready = () => plugin.peers.server !== undefined && plugin.peers.clients.length >= players;
		if (ready()) return Promise.resolve(true);
		return new Promise((resolve) => {
			const finish = (outcome: boolean) => {
				clearTimeout(timer);
				this.off("peers", onPeers);
				resolve(outcome);
			};
			const onPeers = (attachedTo: Session) => {
				if (attachedTo === plugin && ready()) finish(true);
			};
			const timer = setTimeout(() => finish(false), timeoutMs);
			this.on("peers", onPeers);
		});
	}

	detachPeer(peer: Session): void {
		const plugin = peer.linkId ? this.sessions.get(peer.linkId) : undefined;
		if (!plugin) return;

		if (plugin.peers.server === peer) plugin.peers.server = undefined;
		// Spliced rather than blanked, so client 2 becomes client 1 when the first one leaves and
		// a payload aimed at "the only client" still lands.
		const index = plugin.peers.clients.indexOf(peer);
		if (index >= 0) plugin.peers.clients.splice(index, 1);
	}

	add(session: Session): void {
		// A plugin reload can leave the old socket alive; evict it so it doesn't hold names.
		const previous = this.sessions.get(session.sessionId);
		if (previous) {
			previous.dispose(`replaced by a new connection from ${session.placeName}`);
			previous.closeSocket();
		}

		this.sessions.set(session.sessionId, session);
		this.manifest.record(session.placeId, session.placeName, session.tools);
		log(`${session.placeName} connected with ${session.tools.length} tool(s)`);
		this.rebuild();
	}

	remove(session: Session): void {
		if (this.sessions.get(session.sessionId) !== session) return;
		this.sessions.delete(session.sessionId);
		log(`${session.placeName} disconnected`);
		this.rebuild();
	}

	updateTools(session: Session, tools: ToolDefinition[]): void {
		session.tools = tools;
		this.manifest.record(session.placeId, session.placeName, tools);
		log(`${session.placeName} re-registered ${tools.length} tool(s)`);
		this.rebuild();
	}

	list(): ExposedTool[] {
		return [...this.exposed.values()];
	}

	hasSessions(): boolean {
		return this.sessions.size > 0;
	}

	/** True while a call is in flight or a playtest is attached, when dropping the sockets would lose work. */
	isBusy(): boolean {
		return [...this.sessions.values()].some((session) => {
			const { server, clients } = session.peers;
			return session.hasPendingCalls || server !== undefined || clients.length > 0;
		});
	}

	/** One line per live Studio session, then the few most recently seen remembered places, for gizmo_status. */
	describe(): string[] {
		const lines: string[] = [];
		if (this.sessions.size === 0) lines.push("connected Studio sessions: none");
		for (const session of this.sessions.values()) {
			const peers = [session.peers.server ? "server" : "", ...session.peers.clients.map((_, i) => `client${i + 1}`)].filter(Boolean);
			lines.push(
				`connected: "${session.placeName}" placeId=${session.placeId} session=${session.sessionId.slice(0, 8)} ` +
					`tools=${session.tools.length}` + (peers.length ? ` playtest=[${peers.join(", ")}]` : ""),
			);
		}
		const connectedPlaces = new Set([...this.sessions.values()].map((session) => session.placeId));
		const remembered = [...this.manifest.all()]
			.filter(([placeId]) => !connectedPlaces.has(placeId))
			.sort(([, a], [, b]) => b.updatedAt.localeCompare(a.updatedAt));
		for (const [placeId, entry] of remembered.slice(0, REMEMBERED_SHOWN)) {
			lines.push(`remembered (not connected): "${entry.placeName}" placeId=${placeId} last seen ${entry.updatedAt}`);
		}
		const hidden = remembered.length - REMEMBERED_SHOWN;
		if (hidden > 0) lines.push(`...and ${hidden} older remembered place(s) in ${config.manifestPath}`);
		return lines;
	}

	resolve(exposedName: string): ExposedTool | undefined {
		return this.exposed.get(exposedName);
	}

	private contributors(): Contributor[] {
		const live: Contributor[] = [...this.sessions.values()].map((session) => ({
			placeId: session.placeId,
			placeName: session.placeName,
			tools: session.tools,
			discriminator: session.sessionId,
			session,
		}));

		if (!config.listOfflineTools) return live.sort(byPlace);

		const connectedPlaces = new Set(live.map((entry) => entry.placeId));
		const offline: Contributor[] = [];
		for (const [placeId, entry] of this.manifest.all()) {
			if (connectedPlaces.has(placeId)) continue;
			offline.push({
				placeId,
				placeName: entry.placeName,
				tools: entry.tools,
				discriminator: placeId,
			});
		}

		// sessions re-enter the Map at the end on reconnect, so order by place to keep the listing stable
		return [...live.sort(byPlace), ...offline.sort(byPlace)];
	}

	private rebuild(): void {
		const contributors = this.contributors();
		const prefixes = this.assignPrefixes(contributors);
		const next = new Map<string, ExposedTool>();

		for (const [index, contributor] of contributors.entries()) {
			const prefix = prefixes[index];
			const toolsByName = [...contributor.tools].sort((a, b) => a.name.localeCompare(b.name));
			for (const tool of toolsByName) {
				// Internal tools are still callable through tool/invoke; they just aren't offered.
				if (tool.tags?.internal) continue;
				const exposedName = prefix ? `${prefix}__${tool.name}` : tool.name;
				const fingerprint = JSON.stringify(tool, sortedKeys);
				const exposed: ExposedTool = {
					exposedName,
					placeId: contributor.placeId,
					placeName: contributor.placeName,
					// key-sorted copy, so the advertised schema bytes don't depend on plugin table order
					tool: JSON.parse(fingerprint) as ToolDefinition,
					fingerprint,
				};
				if (contributor.session) exposed.session = contributor.session;
				next.set(exposedName, exposed);
			}
		}

		const changed = !sameListing(this.exposed, next);
		this.exposed = next;
		if (changed) this.emit("changed");
	}

	/** One contributor means bare names. Two or more means everything is namespaced. */
	private assignPrefixes(contributors: Contributor[]): (string | undefined)[] {
		if (contributors.length < 2) return contributors.map(() => undefined);

		const counts = new Map<string, number>();
		for (const contributor of contributors) {
			const base = sanitize(contributor.placeName);
			counts.set(base, (counts.get(base) ?? 0) + 1);
		}

		// Two windows on one place, or two places sharing a name, both land here.
		return contributors.map((contributor) => {
			const base = sanitize(contributor.placeName);
			return (counts.get(base) ?? 0) > 1 ? `${base}_${contributor.discriminator.slice(-4)}` : base;
		});
	}
}

function byPlace(a: Contributor, b: Contributor): number {
	return a.placeId.localeCompare(b.placeId) || a.discriminator.localeCompare(b.discriminator);
}

function sortedKeys(_key: string, value: unknown): unknown {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
	return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}

// Order counts too: the client caches the listing as a byte prefix, so a reshuffle is a change.
function sameListing(a: Map<string, ExposedTool>, b: Map<string, ExposedTool>): boolean {
	if (a.size !== b.size) return false;
	const nextEntries = [...b.values()];
	let index = 0;
	for (const tool of a.values()) {
		const other = nextEntries[index++];
		if (!other || other.exposedName !== tool.exposedName || other.fingerprint !== tool.fingerprint) return false;
	}
	return true;
}
