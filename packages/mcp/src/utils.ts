import * as fs from "fs";
import * as path from "path";

export const ALLOWED_ROOTS_ENV = "CLAUDE_CONTEXT_ALLOWED_ROOTS";
const MAX_SYMLINK_DEPTH = 16;

/**
 * Truncate content to specified length
 */
export function truncateContent(content: string, maxLength: number): string {
    if (content.length <= maxLength) {
        return content;
    }
    return content.substring(0, maxLength) + '...';
}

/**
 * Parse delimiter-separated allowed root directories (':' on POSIX, ';' on Windows).
 * Fails closed (throws) when explicitly set to an empty/whitespace/delimiter-only value.
 */
export function parseAllowedRoots(rawValue?: string): string[] {
    if (rawValue === undefined) {
        return [];
    }
    const roots = rawValue
        .split(path.delimiter)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
    if (roots.length === 0) {
        throw new Error(
            `Invalid ${ALLOWED_ROOTS_ENV}: value was set but contains no valid root directories.`
        );
    }
    return roots;
}

/**
 * Resolve a path to its canonical real path, resolving symlinks on existing paths,
 * dangling symlinks (via lstatSync + readlinkSync), and the nearest existing ancestor
 * when the leaf does not yet exist.
 */
export function resolveCanonicalPath(inputPath: string, depth: number = 0): string {
    if (inputPath.includes("\0")) {
        throw new Error("Invalid path: NUL byte is not allowed.");
    }
    if (depth > MAX_SYMLINK_DEPTH) {
        throw new Error(`Too many symlink indirections while resolving '${inputPath}'.`);
    }

    const resolved = path.resolve(inputPath);
    try {
        return fs.realpathSync(resolved);
    } catch (err: any) {
        const code = err?.code;
        if (code && code !== "ENOENT" && code !== "ENOTDIR") {
            throw err;
        }

        // Check if the leaf itself is a dangling symlink (lstat succeeds on broken symlinks)
        try {
            const lst = fs.lstatSync(resolved);
            if (lst.isSymbolicLink()) {
                const target = fs.readlinkSync(resolved);
                const resolvedTarget = path.resolve(path.dirname(resolved), target);
                return resolveCanonicalPath(resolvedTarget, depth + 1);
            }
        } catch {
            // Leaf does not exist at all; proceed to ancestor walk
        }

        const trailingSegments: string[] = [];
        let cursor = resolved;
        while (true) {
            const parent = path.dirname(cursor);
            if (parent === cursor) {
                return resolved;
            }
            trailingSegments.unshift(path.basename(cursor));
            cursor = parent;

            try {
                const lst = fs.lstatSync(cursor);
                if (lst.isSymbolicLink()) {
                    const target = fs.readlinkSync(cursor);
                    const resolvedTarget = path.resolve(path.dirname(cursor), target);
                    const joined = path.join(resolvedTarget, ...trailingSegments);
                    return resolveCanonicalPath(joined, depth + 1);
                }
            } catch {
                // Keep walking up
            }

            try {
                const realAncestor = fs.realpathSync(cursor);
                return path.join(realAncestor, ...trailingSegments);
            } catch {
                // Keep walking up until an existing ancestor is found
            }
        }
    }
}

/**
 * Check whether candidatePath is equal to or strictly inside allowedRoot after
 * canonical symlink resolution. Prevents prefix-collision (/repo vs /repo-other),
 * traversal (..), dangling/live symlink escape, and cross-drive bypasses, while
 * allowing legitimate dot-prefixed child names such as '..fixtures'.
 */
export function isPathWithinRoot(candidatePath: string, allowedRoot: string): boolean {
    let realCandidate = resolveCanonicalPath(candidatePath);
    let realRoot = resolveCanonicalPath(allowedRoot);
    if (process.platform === "win32") {
        realCandidate = realCandidate.toLowerCase();
        realRoot = realRoot.toLowerCase();
    }
    const rel = path.relative(realRoot, realCandidate);
    return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/**
 * Ensure path is absolute. If relative path is provided, resolve it properly.
 * When allowed roots are configured (via parameter or CLAUDE_CONTEXT_ALLOWED_ROOTS),
 * enforce canonical realpath confinement to prevent arbitrary host filesystem access.
 */
export function ensureAbsolutePath(inputPath: string, allowedRoots?: string[]): string {
    if (inputPath.includes("\0")) {
        throw new Error("Invalid path: NUL byte is not allowed.");
    }
    const resolved = path.isAbsolute(inputPath) ? inputPath : path.resolve(inputPath);
    const roots = allowedRoots !== undefined
        ? allowedRoots
        : parseAllowedRoots(process.env[ALLOWED_ROOTS_ENV]);

    if (roots.length > 0) {
        const permitted = roots.some((root) => isPathWithinRoot(resolved, root));
        if (!permitted) {
            throw new Error(
                `Access denied: path '${resolved}' is outside the configured allowed roots (${ALLOWED_ROOTS_ENV}).`
            );
        }
        return resolveCanonicalPath(resolved);
    }

    return resolved;
}

export function trackCodebasePath(codebasePath: string, allowedRoots?: string[]): void {
    const absolutePath = ensureAbsolutePath(codebasePath, allowedRoots);
    console.log(`[TRACKING] Tracked codebase path: ${absolutePath} (not marked as indexed)`);
}
