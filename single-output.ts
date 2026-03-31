import * as fs from "node:fs";
import * as path from "node:path";

export function resolveSingleOutputPath(
	output: string | false | undefined,
	runtimeCwd: string,
	requestedCwd?: string,
): string | undefined {
	if (typeof output !== "string" || !output) return undefined;
	if (path.isAbsolute(output)) return output;
	const baseCwd = requestedCwd
		? (path.isAbsolute(requestedCwd) ? requestedCwd : path.resolve(runtimeCwd, requestedCwd))
		: runtimeCwd;
	return path.resolve(baseCwd, output);
}

export function injectSingleOutputInstruction(task: string, outputPath: string | undefined): string {
	if (!outputPath) return task;
	return `${task}\n\n---\n**Output:** Write your findings to: ${outputPath}`;
}

function hasNonEmptyFile(filePath: string): boolean {
	try {
		const stat = fs.statSync(filePath);
		return stat.isFile() && stat.size > 0;
	} catch {
		return false;
	}
}

function wasOutputWrittenDuringRun(outputPath: string, runStartedAt?: number): boolean {
	if (!runStartedAt) return false;
	try {
		const stat = fs.statSync(outputPath);
		if (!stat.isFile() || stat.size === 0) return false;
		return stat.mtimeMs >= runStartedAt;
	} catch {
		return false;
	}
}

function copyFileOutput(sourcePath: string, outputPath: string): { savedPath?: string; error?: string } {
	try {
		fs.mkdirSync(path.dirname(outputPath), { recursive: true });
		fs.copyFileSync(sourcePath, outputPath);
		return { savedPath: outputPath };
	} catch (err) {
		return { error: err instanceof Error ? err.message : String(err) };
	}
}

export function captureSingleResultArtifact(
	resultArtifactPath: string | undefined,
	sourcePath: string | undefined,
	runStartedAt?: number,
): { capturedPath?: string; error?: string } {
	if (!resultArtifactPath || !sourcePath) return {};
	if (!wasOutputWrittenDuringRun(sourcePath, runStartedAt)) return {};
	return copyFileOutput(sourcePath, resultArtifactPath);
}

export function persistSingleOutput(
	outputPath: string | undefined,
	fullOutput: string,
): { savedPath?: string; error?: string } {
	if (!outputPath) return {};
	try {
		fs.mkdirSync(path.dirname(outputPath), { recursive: true });
		fs.writeFileSync(outputPath, fullOutput, "utf-8");
		return { savedPath: outputPath };
	} catch (err) {
		return { error: err instanceof Error ? err.message : String(err) };
	}
}

export function finalizeSingleOutput(params: {
	fullOutput: string;
	truncatedOutput?: string;
	outputPath?: string;
	exitCode: number;
	runStartedAt?: number;
	resultArtifactPath?: string;
}): {
	displayOutput: string;
	savedPath?: string;
	saveError?: string;
	outputSource?: "text" | "result_artifact" | "agent_written";
} {
	let displayOutput = params.truncatedOutput || params.fullOutput;
	if (params.outputPath && params.exitCode === 0) {
		// Check agent_written first: if the agent wrote directly to outputPath during the run,
		// that is the authoritative source regardless of whether captureSingleResultArtifact
		// also copied it into resultArtifactPath for archival.
		if (wasOutputWrittenDuringRun(params.outputPath, params.runStartedAt)) {
			displayOutput += `\n\n📄 Output saved to: ${params.outputPath}`;
			return { displayOutput, savedPath: params.outputPath, outputSource: "agent_written" };
		}
		// Then check the result artifact (populated by a mechanism independent of outputPath,
		// e.g. future run-infrastructure support for a dedicated *_result.md source).
		if (params.resultArtifactPath && hasNonEmptyFile(params.resultArtifactPath)) {
			const save = copyFileOutput(params.resultArtifactPath, params.outputPath);
			if (save.savedPath) {
				displayOutput += `\n\n📄 Output saved to: ${save.savedPath}`;
				return { displayOutput, savedPath: save.savedPath, outputSource: "result_artifact" };
			}
			if (save.error) {
				displayOutput += `\n\n⚠️ Failed to save output to: ${params.outputPath}\n${save.error}`;
				return { displayOutput, saveError: save.error };
			}
		}
		const save = persistSingleOutput(params.outputPath, params.fullOutput);
		if (save.savedPath) {
			displayOutput += `\n\n📄 Output saved to: ${save.savedPath}`;
			return { displayOutput, savedPath: save.savedPath, outputSource: "text" };
		}
		if (save.error) {
			displayOutput += `\n\n⚠️ Failed to save output to: ${params.outputPath}\n${save.error}`;
			return { displayOutput, saveError: save.error };
		}
	}
	return { displayOutput };
}
