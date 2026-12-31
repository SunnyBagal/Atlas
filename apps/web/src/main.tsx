import './styles/tokens.css';
import './styles/base.css';
import './app/shell.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app';

document.documentElement.dataset.theme = localStorage.getItem('atlas.theme') === 'light' ? 'light' : 'dark';
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
