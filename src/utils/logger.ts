export enum LogLevel {
  ERROR = 0,
  WARN = 1,
  INFO = 2,
  DEBUG = 3
}

class Logger {
  private level: LogLevel;

  constructor(level: string = 'info') {
    this.level = this.parseLogLevel(level);
  }

  private parseLogLevel(level: string): LogLevel {
    switch (level.toLowerCase()) {
      case 'error': return LogLevel.ERROR;
      case 'warn': return LogLevel.WARN;
      case 'info': return LogLevel.INFO;
      case 'debug': return LogLevel.DEBUG;
      default: return LogLevel.INFO;
    }
  }

  private log(level: LogLevel, message: string, ...args: any[]): void {
    if (level <= this.level) {
      const timestamp = new Date().toISOString();
      const levelName = LogLevel[level];
      console.log(`[${timestamp}] ${levelName}: ${message}`, ...args);
    }
  }

  error(message: string, ...args: any[]): void {
    this.log(LogLevel.ERROR, message, ...args);
  }

  warn(message: string, ...args: any[]): void {
    this.log(LogLevel.WARN, message, ...args);
  }

  info(message: string, ...args: any[]): void {
    this.log(LogLevel.INFO, message, ...args);
  }

  debug(message: string, ...args: any[]): void {
    this.log(LogLevel.DEBUG, message, ...args);
  }

  // Enhanced debugging for MCP/OpenAI issues
  mcpDebug(message: string, data?: any): void {
    const enhancedMessage = `🔧 MCP_DEBUG: ${message}`;
    this.info(enhancedMessage, data ? JSON.stringify(data, null, 2) : '');
  }

  openaiDebug(message: string, data?: any): void {
    const enhancedMessage = `🤖 OPENAI_DEBUG: ${message}`;
    this.info(enhancedMessage, data ? JSON.stringify(data, null, 2) : '');
  }

  transferDebug(message: string, data?: any): void {
    const enhancedMessage = `📞 TRANSFER_DEBUG: ${message}`;
    this.info(enhancedMessage, data ? JSON.stringify(data, null, 2) : '');
  }

  // Performance timing helper
  timeOperation<T>(operationName: string, operation: () => T | Promise<T>): Promise<T> {
    return (async () => {
      const startTime = Date.now();
      this.debug(`⏱️ STARTING OPERATION: ${operationName}`);
      
      try {
        const result = await operation();
        const duration = Date.now() - startTime;
        this.debug(`✅ OPERATION COMPLETED: ${operationName} (${duration}ms)`);
        return result;
      } catch (error) {
        const duration = Date.now() - startTime;
        this.error(`❌ OPERATION FAILED: ${operationName} (${duration}ms)`, {
          error: error instanceof Error ? {
            message: error.message,
            stack: error.stack
          } : String(error)
        });
        throw error;
      }
    })();
  }
}

export const logger = new Logger(process.env.LOG_LEVEL);