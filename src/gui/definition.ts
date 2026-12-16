import { Plugin } from "@opencode/plugin/gui"
import mic from "./icons/mic.svg?raw"
import micRecording from "./icons/mic-recording.svg?raw"
import micTranscribing from "./icons/mic-transcribing.svg?raw"
import { en } from "./i18n/en"
import { ru } from "./i18n/ru"

export const definition = Plugin.define({
  icons: {
    mic,
    micRecording,
    micTranscribing,
  },
  i18n: {
    en,
    ru,
  },
})

export type Definition = typeof definition
