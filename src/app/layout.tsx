import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AirWrite — write a sum in the air',
  description:
    'A calculator you write in the air. Your webcam tracks your fingertip, a small neural network reads the digits, and the sum is evaluated in the browser.',
};

export const viewport: Viewport = {
  themeColor: '#07080c',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
