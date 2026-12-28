import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
    ALLOWED_ROOTS_ENV,
    ensureAbsolutePath,
    isPathWithinRoot,
    parseAllowedRoots,
    resolveCanonicalPath,
} from "./utils.js";

function withEnvOverride(name: string, value: string | undefined, run: () => void): void {
    const original = process.env[name];
    if (value === undefined) {
        delete process.env[name];
    } else {
        process.env[name] = value;
    }
    try {
        run();
    } finally {
        if (original === undefined) {
            delete process.env[name];
        } else {
            process.env[name] = original;
        }
    }
}

test("parseAllowedRoots splits by platform delimiter and fails closed on empty/whitespace values", () => {
    const raw = ` /a/b ${path.delimiter} ${path.delimiter} /c/d `;
    assert.deepEqual(parseAllowedRoots(raw), ["/a/b", "/c/d"]);
    assert.deepEqual(parseAllowedRoots(undefined), []);
    assert.throws(() => parseAllowedRoots(""), /Invalid CLAUDE_CONTEXT_ALLOWED_ROOTS/);
    assert.throws(() => parseAllowedRoots("   "), /Invalid CLAUDE_CONTEXT_ALLOWED_ROOTS/);
    assert.throws(() => parseAllowedRoots(path.delimiter), /Invalid CLAUDE_CONTEXT_ALLOWED_ROOTS/);
});

test("ensureAbsolutePath preserves unrestricted behavior when CLAUDE_CONTEXT_ALLOWED_ROOTS is unset", () => {
    withEnvOverride(ALLOWED_ROOTS_ENV, undefined, () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cc-unrestricted-"));
        try {
            assert.equal(ensureAbsolutePath(tmp), tmp);
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});

test("ensureAbsolutePath rejects NUL bytes", () => {
    assert.throws(() => ensureAbsolutePath("/tmp/foo\0bar"), /NUL byte/);
});

test("ensureAbsolutePath allows root, nested paths, and ..fixtures; rejects sibling prefix and traversal", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cc-confinement-"));
    const allowedRoot = path.join(base, "repo");
    const nested = path.join(allowedRoot, "src", "nested");
    const dotPrefixed = path.join(allowedRoot, "..fixtures");
    const siblingPrefix = path.join(base, "repo-other");
    const outside = path.join(base, "secrets");
    fs.mkdirSync(nested, { recursive: true });
    fs.mkdirSync(dotPrefixed, { recursive: true });
    fs.mkdirSync(siblingPrefix, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    try {
        // Exact root, nested child, and legitimate '..fixtures' child allowed
        assert.equal(ensureAbsolutePath(allowedRoot, [allowedRoot]), resolveCanonicalPath(allowedRoot));
        assert.equal(ensureAbsolutePath(nested, [allowedRoot]), resolveCanonicalPath(nested));
        assert.equal(ensureAbsolutePath(dotPrefixed, [allowedRoot]), resolveCanonicalPath(dotPrefixed));

        // Sibling prefix (/repo-other vs /repo) rejected
        assert.throws(
            () => ensureAbsolutePath(siblingPrefix, [allowedRoot]),
            /Access denied:.*outside the configured allowed roots/
        );

        // Parent traversal (..) escaping root rejected
        assert.throws(
            () => ensureAbsolutePath(path.join(allowedRoot, "..", "secrets"), [allowedRoot]),
            /Access denied:.*outside the configured allowed roots/
        );

        // Env-var enforcement supports multiple roots and fails closed on empty string
        const envVal = [allowedRoot, siblingPrefix].join(path.delimiter);
        withEnvOverride(ALLOWED_ROOTS_ENV, envVal, () => {
            assert.equal(ensureAbsolutePath(siblingPrefix), resolveCanonicalPath(siblingPrefix));
            assert.throws(
                () => ensureAbsolutePath(outside),
                /Access denied:.*outside the configured allowed roots/
            );
        });
        withEnvOverride(ALLOWED_ROOTS_ENV, "   ", () => {
            assert.throws(
                () => ensureAbsolutePath(allowedRoot),
                /Invalid CLAUDE_CONTEXT_ALLOWED_ROOTS/
            );
        });
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test("isPathWithinRoot and ensureAbsolutePath block live and dangling symlink escapes", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cc-symlink-"));
    const allowedRoot = path.join(base, "workspace");
    const outside = path.join(base, "outside-ssh");
    const danglingOutside = path.join(base, "not-yet-created-secret");
    fs.mkdirSync(allowedRoot, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    const linkPath = path.join(allowedRoot, "escape-link");
    const danglingLink = path.join(allowedRoot, "dangling-escape");
    try {
        try {
            fs.symlinkSync(outside, linkPath, process.platform === "win32" ? "junction" : "dir");
            fs.symlinkSync(danglingOutside, danglingLink, process.platform === "win32" ? "junction" : "dir");
        } catch {
            // Skip only if OS forbids creating symlinks/junctions
            return;
        }
        assert.equal(isPathWithinRoot(linkPath, allowedRoot), false);
        assert.equal(isPathWithinRoot(path.join(linkPath, "id_rsa"), allowedRoot), false);
        assert.equal(isPathWithinRoot(danglingLink, allowedRoot), false);
        assert.equal(isPathWithinRoot(path.join(danglingLink, "key.pem"), allowedRoot), false);
        assert.throws(
            () => ensureAbsolutePath(linkPath, [allowedRoot]),
            /Access denied:.*outside the configured allowed roots/
        );
        assert.throws(
            () => ensureAbsolutePath(danglingLink, [allowedRoot]),
            /Access denied:.*outside the configured allowed roots/
        );
        assert.throws(
            () => ensureAbsolutePath(path.join(danglingLink, "key.pem"), [allowedRoot]),
            /Access denied:.*outside the configured allowed roots/
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});
