import './globals.css';
import React from 'react';

export const metadata = {
  title: 'Казковий Дзвінок — Дізнайся бажання дитини',
  description: 'Інтерактивний дзвінок від Санти, Миколая та казкових героїв для батьків в Україні',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="uk">
      <body>{children}</body>
    </html>
  );
}
