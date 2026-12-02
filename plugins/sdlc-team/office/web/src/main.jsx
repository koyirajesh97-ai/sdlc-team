import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/schibsted-grotesk';
import '@fontsource/jetbrains-mono/400.css';
import './styles.css';
import App from './App.jsx';
import { start } from './store.js';

start();
createRoot(document.getElementById('root')).render(<App />);
