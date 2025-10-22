# OpenAI Webhook Server

A TypeScript application that handles OpenAI webhooks for real-time call processing, featuring WebSocket communication with OpenAI's real-time model.

## Features

- ✅ OpenAI webhook signature verification
- ✅ Real-time call handling and acceptance
- ✅ WebSocket communication with OpenAI's real-time API
- ✅ Concurrent connection management
- ✅ Comprehensive logging and error handling
- ✅ TypeScript type safety
- ✅ Graceful shutdown handling

## Prerequisites

- Node.js 16.0.0 or higher
- OpenAI API key with webhook access
- OpenAI webhook secret

## Installation

1. Clone the repository:
```bash
git clone <your-repo>
cd openai-webhook-server
```

2. Install dependencies:
```bash
npm install
```

3. Set up environment variables:
```bash
cp .env.example .env
```

Edit `.env` and add your OpenAI credentials:
```
OPENAI_API_KEY=your_openai_api_key_here
OPENAI_WEBHOOK_SECRET=your_webhook_secret_here
PORT=8000
NODE_ENV=development
LOG_LEVEL=info
```

## Development

### Start development server with hot reload:
```bash
npm run dev
```

### Build the project:
```bash
npm run build
```

### Start production server:
```bash
npm start
```

## API Endpoints

### POST /
Webhook endpoint for receiving OpenAI events. Handles `realtime.call.incoming` events by:
1. Verifying webhook signature
2. Accepting the incoming call via OpenAI API
3. Establishing WebSocket connection for real-time communication

### GET /health
Health check endpoint that returns server status and environment information.

## Architecture

```
src/
├── types/           # TypeScript type definitions
├── services/        # Core business logic
│   ├── callService.ts      # OpenAI call acceptance
│   └── websocketService.ts # WebSocket management
├── routes/          # Express route handlers
│   └── webhook.ts          # Webhook processing
├── utils/           # Helper utilities
│   ├── config.ts           # Environment configuration
│   └── logger.ts           # Logging system
└── app.ts          # Main application entry point
```

## Key Components

### Webhook Handler
- Verifies OpenAI webhook signatures
- Processes incoming call events
- Triggers call acceptance and WebSocket connection

### Call Service
- Accepts incoming calls via OpenAI API
- Configures real-time model settings
- Handles API errors and retries

### WebSocket Service
- Manages concurrent WebSocket connections
- Sends initial response messages
- Handles connection lifecycle and cleanup

### Configuration & Logging
- Environment-based configuration
- Structured logging with configurable levels
- Error tracking and debugging support

## Deployment

### Environment Variables
Ensure all required environment variables are set:
- `OPENAI_API_KEY`: Your OpenAI API key
- `OPENAI_WEBHOOK_SECRET`: Webhook signature secret
- `PORT`: Server port (default: 8000)
- `NODE_ENV`: Environment (development/production)
- `LOG_LEVEL`: Logging level (error/warn/info/debug)

### Production Considerations
- Use a process manager like PM2 or systemd
- Set up reverse proxy (nginx/Apache) for SSL termination
- Configure proper firewall rules
- Monitor logs and performance metrics
- Implement health checks and alerting

## Troubleshooting

### Common Issues
1. **Invalid webhook signature**: Verify `OPENAI_WEBHOOK_SECRET` matches your OpenAI configuration
2. **API authentication failed**: Check `OPENAI_API_KEY` is valid and has proper permissions
3. **WebSocket connection failed**: Ensure API key has real-time API access
4. **Port already in use**: Change `PORT` environment variable or stop conflicting processes

### Debugging
Enable debug logging by setting `LOG_LEVEL=debug` to see detailed request/response information.

## License

MIT

proj_OngZh6VE6yks8PQmcpFi0vgr
(858) 239-1237
    