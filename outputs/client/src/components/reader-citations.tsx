import { createContext } from 'react';

export const ReaderCitations=createContext<{ids:readonly string[];open:(id:string)=>void}|null>(null);
