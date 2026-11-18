import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { QueryProvider } from '@/components/providers/QueryProvider';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'FlowPilot',
  description: 'Connect GitHub repositories to FlowPilot.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900">
        <a href="#main-content" className="sr-only focus:not-sr-only focus:p-4">
          Skip to content
        </a>
        <main id="main-content" className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 sm:py-16">
          <QueryProvider>{children}</QueryProvider>
        </main>
      </body>
    </html>
  );
}
