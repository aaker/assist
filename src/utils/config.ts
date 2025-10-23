import dotenv from 'dotenv';
import { ServerConfig, McpServerConfig } from '../types/index.js';

dotenv.config();

const requiredEnvVars = ['OPENAI_API_KEY', 'OPENAI_WEBHOOK_SECRET'];

function validateEnvVars(): void {
  const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);
  
  if (missingVars.length > 0) {
    throw new Error(`Missing required environment variables: ${missingVars.join(', ')}`);
  }
}

export function getConfig(): ServerConfig {
  validateEnvVars();
  
  return {
    port: parseInt(process.env.PORT || '8000', 10),
    openaiApiKey: process.env.OPENAI_API_KEY!,
    openaiWebhookSecret: process.env.OPENAI_WEBHOOK_SECRET!,
    nodeEnv: process.env.NODE_ENV || 'development',
    logLevel: process.env.LOG_LEVEL || 'info'
  };
}

export function getMcpServers(authKey: string): McpServerConfig[] {
  const mcpServers: McpServerConfig[] = [];
  
  // Parse MCP server configurations from environment variables
  // Format: MCP_SERVER_1_LABEL, MCP_SERVER_1_URL, MCP_SERVER_1_APPROVAL
  let serverIndex = 1;
  
  while (true) {
    console.log(`Checking MCP server ${serverIndex} configuration...`);
    const labelKey = `MCP_SERVER_${serverIndex}_LABEL`;
    const urlKey = `MCP_SERVER_${serverIndex}_URL`;
    const nsApiServerUrl = process.env.NS_API_SERVER_URL;
    const approvalKey = `MCP_SERVER_${serverIndex}_APPROVAL`;
    
    const label = process.env[labelKey];
    const url = process.env[urlKey];
    
    if (!label || !url) {
      console.log(`No configuration found for MCP server ${serverIndex}.`);
      break; // No more servers configured
    }
    
    const server: McpServerConfig = {
      server_label: label,
      server_url: url,
      authorization: "Bearer " + authKey,
      "x-openapi-base-url": nsApiServerUrl,
      require_approval: (process.env[approvalKey] as 'never' | 'first_time' | 'always') || 'never'
    };
    console.log(`MCP server ${serverIndex} configuration found:`, server);

    mcpServers.push(server);
    serverIndex++;
  }
  
  return mcpServers;
}