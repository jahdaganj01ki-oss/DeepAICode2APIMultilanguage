import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, readFile } from 'node:fs/promises';
import * as path from 'node:path';

export async function prepareGatewayBinary(
  bundledPath: string,
  storageDirectory: string,
  executableName: string,
  platform: string,
): Promise<string> {
  const contents = await readFile(bundledPath);
  const hash = createHash('sha256').update(contents).digest('hex');
  const parsedName = path.parse(executableName);
  const cachedName = `${parsedName.name}-${hash}${parsedName.ext}`;
  const executablePath = path.join(storageDirectory, cachedName);
  await mkdir(storageDirectory, { recursive: true, mode: 0o700 });
  try {
    await copyFile(bundledPath, executablePath, constants.COPYFILE_EXCL);
  } catch (error) {
    if (!isAlreadyExistsError(error)) {
      throw error;
    }
  }
  if (platform !== 'win32') {
    await chmod(executablePath, 0o700);
  }
  return executablePath;
}

function isAlreadyExistsError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'EEXIST';
}
