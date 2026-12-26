import { useColorScheme } from 'react-native';

const light = { bg: '#FFFFFF', surface: '#F2F3F5', line: '#E1E3E8', text: '#101114', muted: '#5D626D', accent: '#2438E0', onAccent: '#FFFFFF', danger: '#C0202B', scrim: 'rgba(255,255,255,0.94)' };
const dark: typeof light = { bg: '#0D0E11', surface: '#1B1D22', line: '#2D3038', text: '#F5F6F8', muted: '#A2A8B5', accent: '#8C9AFF', onAccent: '#0B0F33', danger: '#FF858B', scrim: 'rgba(13,14,17,0.92)' };

export type Theme = typeof light;
export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);
export const RADIUS = 14;
export const GUTTER = 16;
