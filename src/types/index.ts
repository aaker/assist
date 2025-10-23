export interface OpenAIWebhookEvent {
  type: string;
  data: any;
}

export interface RealtimeCallIncomingEvent extends OpenAIWebhookEvent {
  type: 'realtime.call.incoming';
  data: {
    call_id: string;
    [key: string]: any;
  };
}

export interface CallAcceptPayload {
  type: 'realtime';
  instructions: string;
  model: string;
  // output_modalities: string[];
  // voice: string;
  // audio: {
  //   input: {
  //     format: string;
  //   };
  //   output: {
  //     format: string;
  //   };
  // };
}

export interface ResponseCreatePayload {
  type: 'response.create';
  response: {
    instructions: string;
    output_modalities?: string[];
  };
}

export interface WebSocketMessage {
  type: string;
  [key: string]: any;
}

export interface TransferRequest {
  callId: string;
  transferTo: string;
  reason?: string;
}

export interface ConversationItemMessage {
  type: 'conversation.item.created';
  item: {
    id: string;
    type: 'message';
    role: 'user' | 'assistant';
    content?: Array<{
      type: 'input_text' | 'text';
      text: string;
    }>;
  };
}

export interface ServerConfig {
  port: number;
  openaiApiKey: string;
  openaiWebhookSecret: string;
  nodeEnv: string;
  logLevel: string;
}

export interface McpServerConfig {
  server_label: string;
  server_url: string;
  authorization: string;
  "x-openapi-base-url"?: string;
  require_approval: 'never' | 'first_time' | 'always';
}

export interface ClientSecretRequest {
  session: {
    type: 'realtime';
    model: string;
    tools?: Array<{
      type: 'mcp';
    } & McpServerConfig>;
  };
}

export interface ClientSecretResponse {
  value: string;
  expires_at: number;
  session: {
    type: string;
    model: string;
    object: string;
    tools?: Array<{
      type: 'mcp';
    } & McpServerConfig>;
  };
}

