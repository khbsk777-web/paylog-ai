// Re-export the native module. On web, it will be resolved to PaylogNotificationsModule.web.ts
// and on native platforms to PaylogNotificationsModule.ts
export { default } from './src/PaylogNotificationsModule';
export * from './src/PaylogNotifications.types';
