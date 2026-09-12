import { ProcessRunner } from '../jobs/processRunner';

const processes = new ProcessRunner();

export function runMediaProcess(
  command: string,
  args: string[],
  category: string,
  timeoutMs = 60 * 60_000
): Promise<void> {
  return processes.run({ command, args, category, timeoutMs }).then(() => undefined);
}

export function captureMediaProcess(
  command: string,
  args: string[],
  category: string,
  timeoutMs = 10 * 60_000
): Promise<string> {
  return processes.run({ command, args, category, timeoutMs }).then((result) => `${result.stdout}\n${result.stderr}`);
}
