#!/usr/bin/env node
import { constants, open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { verifyDeveloperEvidence } from './quality.mjs';

const usage = 'Usage: node platform/verify-revision.mjs --policy FILE --revision FULL_SHA --run ID';
const policyLimit = 64 * 1024;

async function loadPolicy(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    const { size } = info;
    if (!info.isFile() || size === 0 || size > policyLimit) {
      throw new Error('Invalid policy file');
    }
    const source = Buffer.alloc(size + 1);
    let total = 0;
    while (total < source.length) {
      const { bytesRead } = await file.read(source, total, source.length - total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== size) throw new Error('Policy file changed while reading');
    return JSON.parse(source.toString('utf8', 0, total));
  } finally {
    await file.close();
  }
}

async function run(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Set SDLC_GITHUB_READ_TOKEN for repositories that require authenticated reads.');
    return 0;
  }

  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        policy: { type: 'string', multiple: true },
        revision: { type: 'string', multiple: true },
        run: { type: 'string', multiple: true }
      }
    }));
    if (['policy', 'revision', 'run'].some(name => values[name]?.length !== 1)) {
      throw new Error('Missing or repeated option');
    }
  } catch {
    console.error(usage);
    return 2;
  }

  const [revision] = values.revision;
  const [runText] = values.run;
  const runId = Number(runText);
  if (!/^[0-9a-f]{40}$/.test(revision) || !/^[1-9][0-9]*$/.test(runText) ||
      !Number.isSafeInteger(runId)) {
    console.error('Provide a lowercase 40-character commit SHA and a positive numeric workflow run ID.');
    return 2;
  }

  let policy;
  try {
    policy = await loadPolicy(values.policy[0]);
  } catch {
    console.error('The trusted policy must be a readable JSON file no larger than 64 KiB.');
    return 2;
  }

  try {
    const evidence = await verifyDeveloperEvidence({
      revision, runId, policy, token: process.env.SDLC_GITHUB_READ_TOKEN
    });
    console.log(JSON.stringify(evidence, null, 2));
    return evidence.passed ? 0 : 1;
  } catch (error) {
    // Do not print exceptions from fetch or JSON parsing, which can include sensitive data.
    const status = /^GitHub evidence request failed \(HTTP ([0-9]{3})\)$/.exec(error?.message)?.[1];
    if (error?.message === 'A trusted repository, pinned workflow and unique required CI jobs are required') {
      console.error(error.message);
    } else if (status) {
      console.error(`GitHub evidence is unavailable (HTTP ${status}).`);
    } else {
      console.error('GitHub evidence is unavailable.');
    }
    return 2;
  }
}

process.exitCode = await run(process.argv.slice(2));
