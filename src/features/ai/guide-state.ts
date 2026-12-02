import { signal } from "nsh";

export const aiGuideOpen = signal(false);
export const openAiGuide = () => aiGuideOpen.set(true);
