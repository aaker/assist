import fetch from 'node-fetch';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { CallAcceptPayload, ClientSecretRequest, ClientSecretResponse, McpServerConfig } from '../types/index.js';

const config = getConfig();

let authHeaders = {
  Authorization: `Bearer ${config.openaiApiKey}`,
  "x-openapi-base-url": (config as any)["x-openapi-base-url"],
  'Content-Type': 'application/json'
};

  // voice: 'alloy',
  // //output_modalities: ['audio'], // Specify desired output modalities
  // audio: {
  //   input: {
  //     format: 'g711_ulaw'
  //   },
  //   output: {
  //     format: 'g711_ulaw'
  //   }
  // },



const callAcceptPayload: CallAcceptPayload = {
  type: 'realtime',
  instructions: 'You MUST respond only in English. Please do NOT make up information. You are a virtual receptionist for {COMPANY}. You have access to the ns-api MCP tool - USE IT IMMEDIATELY when the call starts to get the directory of users and queues.  The MCP tool uses "~" as a wildcard for the domain. Always use this tool before helping with transfers or directory questions. When transferring, use format: "I\'ll transfer you now. TRANSFER_REQUEST:2000".',
  model: 'gpt-realtime' // 'gpt-realtime'
};

export async function createClientSecret(mcpServers?: McpServerConfig[]): Promise<ClientSecretResponse> {
  const url = 'https://api.openai.com/v1/realtime/client_secrets';
  
  const requestBody: ClientSecretRequest = {
    session: {
      type: 'realtime',
      model: 'gpt-realtime',
      ...(mcpServers && mcpServers.length > 0 && {
        tools: mcpServers.map(server => ({
          type: 'mcp' as const,
          ...server
        }))
      })
    }
  };
  
  logger.info('Creating client secret:', { url, requestBody: JSON.stringify(requestBody, null, 2) });

  if (requestBody.session.tools) {
    logger.info('MCP tools configured for client secret:', { 
      toolCount: requestBody.session.tools.length,
      tools: requestBody.session.tools.map(tool => ({
        type: tool.type,
        server_label: tool.server_label,
        server_url: tool.server_url
      }))
    });
  } else {
    logger.warn('No MCP tools configured in client secret request');
  }
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(requestBody)
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }
    
    const responseData = await response.json() as ClientSecretResponse;
    
    logger.info('Client secret response data:', responseData);

    logger.info('Client secret created successfully:', { 
      expires_at: responseData?.expires_at,
      secretLength: responseData?.value?.length 
    });
    
    return responseData;
  } catch (error) {
    logger.error('Failed to create client secret:', { 
      error: error instanceof Error ? error.message : String(error) 
    });
    throw error;
  }
}

export async function acceptCallWithClientSecret(callId: string, clientSecret: string, description?: string): Promise<void> {
  const url = `https://api.openai.com/v1/realtime/calls/${callId}/accept`;

  const clientSecretHeaders = {
    Authorization: `Bearer ${clientSecret}`,
    'Content-Type': 'application/json'
  };

  callAcceptPayload.instructions = callAcceptPayload.instructions.replace('{COMPANY}', description || ' our company');

  logger.info('Accepting call with client secret:', { callId, url, callAcceptPayload });

  try { 
    const response = await fetch(url, {
      method: 'POST',
      headers: clientSecretHeaders,
      body: JSON.stringify(callAcceptPayload)
    });

    logger.info('Post Accepting call with client secret:', { callId, url });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const responseText = await response.text();
    const responseData = responseText ? JSON.parse(responseText) : null;
    logger.info('Call accepted successfully with client secret:', { callId, response: responseData });
  } catch (error) {
    logger.error('Failed to accept call with client secret:', { callId, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

export async function acceptCall(callId: string): Promise<void> {
  const url = `https://api.openai.com/v1/realtime/calls/${callId}/accept`;

  logger.info('Accepting call:', { callId, url, callAcceptPayload });

  try { 
    const response = await fetch(url, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(callAcceptPayload)
    });

    logger.info('Post Accepting call:', { callId, url });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const responseText = await response.text();
    const responseData = responseText ? JSON.parse(responseText) : null;
    logger.info('Call accepted successfully:', { callId, response: responseData });
  } catch (error) {
    logger.error('Failed to accept call:', { callId, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}