"""Tokenise keyword spellings with the model's BPE (what `sherpa-onnx-cli text2token --tokens-type bpe` does)."""
import sys
import sentencepiece as spm

sp = spm.SentencePieceProcessor()
sp.load(sys.argv[1])
for spelling in sys.argv[2:]:
    pieces = sp.encode(spelling.upper(), out_type=str)
    print(f"{' '.join(pieces)}\t{spelling}")
