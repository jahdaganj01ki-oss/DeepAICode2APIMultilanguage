import { spawn, ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, chmod, mkdir } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const masterKeyName = 'deepaiCopilot.gatewayMasterKey';
const binaryStem = 'deepaicode2api';

export class GatewayProcessManager {
  private child: ChildProcess | undefined;
  private endpoint: string | undefined;
  private startPromise: Promise<string> | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {}

  async ensureStarted(): Promise<string> {
    if (this.child && this.endpoint && this.child.exitCode === null && this.child.signalCode === null) {
      return this.endpoint;
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = this.startGateway();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = undefined;
    }
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = undefined;
    this.endpoint = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      return;
    }

    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGTERM');
    await Promise.race([exited, delay(3000)]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }

  private async startGateway(): Promise<string> {
    const platform = process.platform;
    const architecture = toGoArchitecture(process.arch);
    const executableName = `${binaryStem}-${platform}-${architecture}${platform === 'win32' ? '.exe' : ''}`;
    const bundledPath = this.context.asAbsolutePath(path.join('resources', 'bin', executableName));
    const storagePath = this.context.globalStorageUri.fsPath;
    const executablePath = path.join(storagePath, 'bin', executableName);
    await mkdir(path.dirname(executablePath), { recursive: true, mode: 0o700 });
    await copyFile(bundledPath, executablePath);
    if (platform !== 'win32') {
      await chmod(executablePath, 0o700);
    }

    const port = await allocateLocalPort();
    const endpoint = `http://127.0.0.1:${port}`;
    const dataPath = path.join(storagePath, 'gateway-data.json');
    const masterKey = await this.getMasterKey();
    const child = spawn(executablePath, ['-host', '127.0.0.1', '-port', String(port), '-data', dataPath], {
      cwd: storagePath,
      env: {
        ...process.env,
        DEEPAI2API_MASTER_KEY: masterKey,
      },
      stdio: 'ignore',
      windowsHide: true,
    });
    this.child = child;
    this.endpoint = endpoint;

    let spawnError: Error | undefined;
    child.once('error', (error) => {
      spawnError = error;
    });
    try {
      await waitForGateway(child, endpoint, () => spawnError);
      return endpoint;
    } catch (error) {
      await this.stop();
      if (spawnError) {
        throw new Error(`Der integrierte Gateway-Prozess konnte nicht gestartet werden: ${spawnError.message}`);
      }
      throw error;
    }
  }

  private async getMasterKey(): Promise<string> {
    const stored = await this.context.secrets.get(masterKeyName);
    if (stored) {
      return stored;
    }
    const generated = randomBytes(32).toString('hex');
    await this.context.secrets.store(masterKeyName, generated);
    return generated;
  }
}

function toGoArchitecture(architecture: string): string {
  switch (architecture) {
    case 'x64':
      return 'amd64';
    case 'arm64':
      return 'arm64';
    default:
      throw new Error(`Die integrierte Gateway-Version unterstützt die Architektur "${architecture}" nicht.`);
  }
}

function allocateLocalPort(): Promise<number> {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Es konnte kein lokaler Gateway-Port reserviert werden.'));
        return;
      }
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(address.port);
      });
    });
  });
}

async function waitForGateway(
  child: ChildProcess,
  endpoint: string,
  getSpawnError: () => Error | undefined,
): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const spawnError = getSpawnError();
    if (spawnError) {
      throw new Error(`Der integrierte Gateway-Prozess konnte nicht gestartet werden: ${spawnError.message}`);
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Der integrierte Gateway-Prozess wurde vor dem Start beendet (${child.exitCode ?? child.signalCode}).`);
    }
    try {
      const response = await fetch(`${endpoint}/ping`, { signal: AbortSignal.timeout(400) });
      if (response.ok && (await response.text()) === 'pong') {
        return;
      }
    } catch (error) {
      if (attempt === 59) {
        const detail = error instanceof Error ? `: ${error.message}` : '';
        throw new Error(`Der integrierte Gateway wurde nicht rechtzeitig bereit${detail}`);
      }
    }
    await delay(250);
  }
  throw new Error('Der integrierte Gateway wurde nicht rechtzeitig bereit.');
}
