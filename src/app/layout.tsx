import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AirWrite — write a sum in the air',
  description:
    'A calculator you write in the air. Your webcam tracks your fingertip, a small neural network reads the digits, the shape of the stroke gives the operator, and the sum is worked out in the browser.',
};

export const viewport: Viewport = {
  themeColor: '#f3ecdf',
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
