import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { finalizeSingleOutput, injectSingleOutputInstruction, resolveSingleOutputPath } from "./single-output.ts";

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (!dir) continue;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("resolveSingleOutputPath", () => {
	it("keeps absolute paths unchanged", () => {
		const absolutePath = path.join(os.tmpdir(), "pi-subagents-abs", "report.md");
		const resolved = resolveSingleOutputPath(absolutePath, "/repo", "/override");
		assert.equal(resolved, absolutePath);
	});

	it("resolves relative paths against requested cwd", () => {
		const resolved = resolveSingleOutputPath("reviews/report.md", "/runtime", "/requested");
		assert.equal(resolved, path.resolve("/requested", "reviews/report.md"));
	});

	it("resolves relative paths against runtime cwd when requested cwd is absent", () => {
		const resolved = resolveSingleOutputPath("reviews/report.md", "/runtime");
		assert.equal(resolved, path.resolve("/runtime", "reviews/report.md"));
	});

	it("resolves relative requested cwd from runtime cwd before resolving output", () => {
		const resolved = resolveSingleOutputPath("reviews/report.md", "/runtime", "nested/work");
		assert.equal(resolved, path.resolve("/runtime", "nested/work", "reviews/report.md"));
	});
});

describe("injectSingleOutputInstruction", () => {
	it("appends output instruction with resolved path", () => {
		const output = injectSingleOutputInstruction("Analyze this", "/tmp/report.md");
		assert.match(output, /Write your findings to: \/tmp\/report.md/);
	});
});

describe("finalizeSingleOutput", () => {
	it("persists full output while displaying truncated output", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");
		const fullOutput = "line 1\nline 2\nline 3";
		const truncatedOutput = "[TRUNCATED]\nline 1";

		const result = finalizeSingleOutput({
			fullOutput,
			truncatedOutput,
			outputPath,
			exitCode: 0,
		});

		assert.match(result.displayOutput, /^\[TRUNCATED\]\nline 1/);
		assert.match(result.displayOutput, /📄 Output saved to:/);
		assert.equal(fs.readFileSync(outputPath, "utf-8"), fullOutput);
		// Persisting assistant response text → outputSource: "text"
		assert.equal(result.outputSource, "text");
	});

	it("publishes from a dedicated result artifact when present", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");
		const resultArtifactPath = path.join(dir, "result.md");
		fs.writeFileSync(resultArtifactPath, "rich report from result artifact", "utf-8");

		const result = finalizeSingleOutput({
			fullOutput: "Done — findings written.",
			outputPath,
			exitCode: 0,
			resultArtifactPath,
		});

		assert.match(result.displayOutput, /📄 Output saved to:/);
		assert.equal(fs.readFileSync(outputPath, "utf-8"), "rich report from result artifact");
		// Published from result artifact → outputSource: "result_artifact"
		assert.equal(result.outputSource, "result_artifact");
	});

	it("preserves agent-written output created during the run", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");
		const runStartedAt = Date.now() - 1000;
		fs.writeFileSync(outputPath, "rich report from write tool", "utf-8");

		const result = finalizeSingleOutput({
			fullOutput: "Done — findings written.",
			outputPath,
			exitCode: 0,
			runStartedAt,
		});

		assert.match(result.displayOutput, /📄 Output saved to:/);
		assert.equal(fs.readFileSync(outputPath, "utf-8"), "rich report from write tool");
		// Agent wrote the file during the run → outputSource: "agent_written"
		assert.equal(result.outputSource, "agent_written");
	});

	it("overwrites stale pre-existing output files from before the run", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");
		fs.writeFileSync(outputPath, "stale content", "utf-8");
		const staleTime = new Date(Date.now() - 60_000);
		fs.utimesSync(outputPath, staleTime, staleTime);
		const runStartedAt = Date.now() - 1000;

		const result = finalizeSingleOutput({
			fullOutput: "fresh response",
			outputPath,
			exitCode: 0,
			runStartedAt,
		});

		assert.match(result.displayOutput, /📄 Output saved to:/);
		assert.equal(fs.readFileSync(outputPath, "utf-8"), "fresh response");
	});

	it("does not write output file on failed runs", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");

		const result = finalizeSingleOutput({
			fullOutput: "full output",
			truncatedOutput: "truncated output",
			outputPath,
			exitCode: 1,
		});

		assert.equal(result.displayOutput, "truncated output");
		assert.equal(fs.existsSync(outputPath), false);
		// Failed runs → no outputSource
		assert.equal(result.outputSource, undefined);
	});

	it("returns no outputSource when no output path is configured", () => {
		const result = finalizeSingleOutput({
			fullOutput: "some output",
			exitCode: 0,
		});

		assert.equal(result.outputSource, undefined);
		assert.equal(result.savedPath, undefined);
	});

	it("agent_written takes precedence over result_artifact when agent wrote directly to output path", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");
		const resultArtifactPath = path.join(dir, "result.md");
		// Simulate captureSingleResultArtifact having archived the agent-written file:
		// both outputPath and resultArtifactPath contain the same content.
		fs.writeFileSync(outputPath, "agent-written content", "utf-8");
		fs.writeFileSync(resultArtifactPath, "agent-written content", "utf-8");
		const runStartedAt = Date.now() - 1000;

		const result = finalizeSingleOutput({
			fullOutput: "Done",
			outputPath,
			exitCode: 0,
			runStartedAt,
			resultArtifactPath,
		});

		// agent_written wins: the agent wrote directly to outputPath; the result artifact
		// is only an archival copy made by captureSingleResultArtifact, not the original source.
		assert.equal(result.outputSource, "agent_written");
		assert.equal(fs.readFileSync(outputPath, "utf-8"), "agent-written content");
	});

	it("result_artifact is used when agent did not write to output path", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-output-test-"));
		tempDirs.push(dir);
		const outputPath = path.join(dir, "review.md");
		const resultArtifactPath = path.join(dir, "result.md");
		// Only the result artifact exists — agent did not write to outputPath
		fs.writeFileSync(resultArtifactPath, "artifact content", "utf-8");
		const runStartedAt = Date.now() - 1000;
		// outputPath does NOT exist

		const result = finalizeSingleOutput({
			fullOutput: "Done",
			outputPath,
			exitCode: 0,
			runStartedAt,
			resultArtifactPath,
		});

		// result_artifact is used because the agent did not write to outputPath
		assert.equal(result.outputSource, "result_artifact");
		assert.equal(fs.readFileSync(outputPath, "utf-8"), "artifact content");
	});
});
