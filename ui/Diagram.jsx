import React from 'react';

// Exploded view of an environment with four work items.
export function Diagram() {
  return <svg className="diagram" aria-hidden="true" viewBox="0 0 530 306" fill="none">
    <defs>
      <pattern id="grid" width="48" height="26" patternUnits="userSpaceOnUse">
        <path d="M0 13 24 0 48 13 24 26Z" stroke="#86b6f5" strokeWidth=".7" opacity=".43"/>
      </pattern>
      <linearGradient id="floor" x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#85bbff" stopOpacity=".1"/><stop offset="1" stopColor="#5a9bfd" stopOpacity=".56"/>
      </linearGradient>
      <linearGradient id="top" x1="0" y1="1" x2="1" y2="0">
        <stop stopColor="#0c59da"/><stop offset="1" stopColor="#4996ff"/>
      </linearGradient>
      <linearGradient id="front"><stop stopColor="#074abd"/><stop offset="1" stopColor="#2877ee"/></linearGradient>
      <path id="tile" d="M-110 -3 -9 -58Q0 -63 9 -58L110 -3Q116 0 110 3L9 58Q0 63 -9 58L-110 3Q-116 0 -110 -3Z"/>
      <g id="base">
        <path d="M-113 0V10Q-113 13 -108 15L-8 69Q0 73 8 69L108 15Q113 13 113 10V0" fill="#bfdcff" stroke="#7fb2ff"/>
        <use href="#tile" fill="url(#floor)" stroke="#68a4fb"/>
        <path d="M-50 40 -16 58" stroke="white" strokeWidth="2" strokeLinecap="round"/>
      </g>
      <g id="card">
        <rect width="84" height="46" rx="6" fill="#d5e8ff" stroke="#78acfa" strokeWidth="1.5"/>
        <rect y="-4" width="84" height="46" rx="6" fill="#fff" stroke="#8bbafe" strokeWidth="1.5"/>
        <rect x="10" y="7" width="14" height="14" rx="3" fill="currentColor"/>
        <path d="m13 14 3 3 5-6" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        <path d="M32 11H72M32 19H60M11 30H48" stroke="#c0d7fc" strokeLinecap="round" strokeWidth="4"/>
      </g>
    </defs>
    <path d="M0 0h530v306H0z" fill="url(#grid)" opacity=".6"/>
    <g stroke="#78abf4" strokeWidth="1.5" strokeLinejoin="round">
      <path d="m18 141 58 32 69-38M119 252l77-42M375 161l58-32 84 45M425 235l-74-40M121 83 204 38" strokeDasharray="5 5"/>
      <circle cx="76" cy="173" r="4" fill="#fff"/>
      <circle cx="433" cy="129" r="4" fill="#fff"/>
      <circle cx="119" cy="252" r="4" fill="#388bff"/>
      <circle cx="425" cy="235" r="4" fill="#388bff"/>
    </g>
    <g transform="translate(268 193)">
      <use href="#tile" y="32" fill="#6fa8ff" opacity=".14"/>
      <use href="#base"/>
      <use href="#base" y="-30"/>
      <path d="M-113 -72v74M113 -72v74M0 -15v75" stroke="#3e82ee" strokeDasharray="3 4"/>
      <path d="M-113 -70v17q0 3 5 6L-8 7Q0 11 8 7l100-54q5-3 5-6v-17" fill="url(#front)"/>
      <use href="#tile" y="-70" fill="url(#top)"/>
      <g transform="matrix(.62 -.338 .62 .338 -89 -57)">
        <use href="#card" color="#206be5"/>
        <use href="#card" x="96" color="#22a06b"/>
        <use href="#card" y="60" color="#ef9140"/>
        <use href="#card" x="96" y="60" color="#206be5"/>
      </g>
      <path d="M-98-54 -80-44M-72-40 -67-37" stroke="#b9dcff" strokeWidth="3" strokeLinecap="round"/>
    </g>
    <g transform="translate(388 70)">
      <path d="M-21 0 0-12 21 0 0 12Z" fill="#89b9ff"/>
      <path d="M-21 0v23L0 35V12Z" fill="#0c59cf"/>
      <path d="M21 0v23L0 35V12Z" fill="#438bff"/>
    </g>
    <path d="M131 86h18m-9-9v18m246 105h14m-7-7v14M309 38h12m-6-6v12" stroke="#468dfb" strokeWidth="2.5" strokeLinecap="round"/>
  </svg>;
}
