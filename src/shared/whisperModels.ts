import type { WhisperModel } from "./types";

export const WHISPER_MODELS: WhisperModel[] = [
  { id: "tiny", label: "Tiny", disk: "75 MiB", sha1: "bd577a113a864445d4c299885e0cb97d4ba92b5f", multilingual: true },
  { id: "tiny.en", label: "Tiny English", disk: "75 MiB", sha1: "c78c86eb1a8faa21b369bcd33207cc90d64ae9df", multilingual: false },
  { id: "base", label: "Base", disk: "142 MiB", sha1: "465707469ff3a37a2b9b8d8f89f2f99de7299dac", multilingual: true },
  { id: "base.en", label: "Base English", disk: "142 MiB", sha1: "137c40403d78fd54d454da0f9bd998f78703390c", multilingual: false },
  { id: "small", label: "Small", disk: "466 MiB", sha1: "55356645c2b361a969dfd0ef2c5a50d530afd8d5", multilingual: true },
  { id: "small.en", label: "Small English", disk: "466 MiB", sha1: "db8a495a91d927739e50b3fc1cc4c6b8f6c2d022", multilingual: false },
  { id: "small.en-tdrz", label: "Small English + diarization", disk: "465 MiB", sha1: "b6c6e7e89af1a35c08e6de56b66ca6a02a2fdfa1", multilingual: false, diarization: true },
  { id: "medium", label: "Medium", disk: "1.5 GiB", sha1: "fd9727b6e1217c2f614f9b698455c4ffd82463b4", multilingual: true },
  { id: "medium.en", label: "Medium English", disk: "1.5 GiB", sha1: "8c30f0e44ce9560643ebd10bbe50cd20eafd3723", multilingual: false },
  { id: "large-v1", label: "Large v1", disk: "2.9 GiB", sha1: "b1caaf735c4cc1429223d5a74f0f4d0b9b59a299", multilingual: true },
  { id: "large-v2", label: "Large v2", disk: "2.9 GiB", sha1: "0f4c8e34f21cf1a914c59d8b3ce882345ad349d6", multilingual: true },
  { id: "large-v2-q5_0", label: "Large v2 Q5", disk: "1.1 GiB", sha1: "00e39f2196344e901b3a2bd5814807a769bd1630", multilingual: true, quantized: true },
  { id: "large-v3", label: "Large v3", disk: "2.9 GiB", sha1: "ad82bf6a9043ceed055076d0fd39f5f186ff8062", multilingual: true },
  { id: "large-v3-q5_0", label: "Large v3 Q5", disk: "1.1 GiB", sha1: "e6e2ed78495d403bef4b7cff42ef4aaadcfea8de", multilingual: true, quantized: true },
  { id: "large-v3-turbo", label: "Large v3 Turbo", disk: "1.5 GiB", sha1: "4af2b29d7ec73d781377bfd1758ca957a807e941", multilingual: true },
  { id: "large-v3-turbo-q5_0", label: "Large v3 Turbo Q5", disk: "547 MiB", sha1: "e050f7970618a659205450ad97eb95a18d69c9ee", multilingual: true, quantized: true }
];

export const getWhisperModel = (id: string): WhisperModel =>
  WHISPER_MODELS.find((model) => model.id === id) ?? WHISPER_MODELS.find((model) => model.id === "medium")!;
