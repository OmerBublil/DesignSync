// Centralised access to environment configuration.

export const config = {
  anthropicKey: () => process.env.ANTHROPIC_API_KEY || "",
  anthropicModel: () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
  figmaToken: () => process.env.FIGMA_TOKEN || "",
  githubToken: () => process.env.GITHUB_TOKEN || "",
  chromiumPath: () => process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
};

export function integrationStatus() {
  return {
    anthropic: !!config.anthropicKey(),
    figma: !!config.figmaToken(),
    github: !!config.githubToken(),
    model: config.anthropicModel(),
  };
}

export class ConfigError extends Error {
  constructor(what: string, envVar: string) {
    super(`${what} is not configured. Add ${envVar} to .env.local and restart the dev server.`);
  }
}
