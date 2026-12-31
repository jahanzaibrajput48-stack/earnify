// Send a real test OTP through the configured channel.
// Usage: node scripts/test-otp.mjs email you@example.com 123456
//        node scripts/test-otp.mjs mobile +923001234567 123456
import { config } from '../src/config.js';
import { deliverOtp, deliveryReady } from '../src/services/otp-delivery.js';

const [channel, destination, code = '123456'] = process.argv.slice(2);
if (!['email', 'mobile'].includes(channel) || !destination) {
  console.log('Usage: node scripts/test-otp.mjs <email|mobile> <destination> [code]');
  process.exit(1);
}
if (config.otpDevMode) {
  console.log('OTP_DEV_MODE=true right now — set it to false in server/.env to send real codes.');
  process.exit(1);
}
console.log('Configured:', deliveryReady());
try {
  const result = await deliverOtp({ channel, destination, code, displayName: 'Tester' });
  console.log('Result:', result);
} catch (error) {
  console.error('Failed:', error.message);
  process.exit(1);
}
