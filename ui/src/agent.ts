import { rovo } from '@forge/bridge';

export async function askAgent(prompt: string): Promise<void> {
  await rovo.open({ type: 'forge', agentName: 'Before It Breaks', agentKey: 'calls-agent', prompt });
}

/** The page keeps this one promise. A slow site check never holds up a scan. */
export async function agentForPage() {
  try {
    return (await rovo?.isEnabled()) === true ? askAgent : null;
  } catch {
    return null;
  }
}
