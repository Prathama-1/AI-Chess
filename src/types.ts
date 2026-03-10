import { Chess } from 'chess.js';

export interface GameState {
  fen: string;
  turn: 'w' | 'b';
  isCheck: boolean;
  isCheckmate: boolean;
  isDraw: boolean;
  lastMove?: { from: string; to: string; piece: string };
  history: string[];
}

export const initialGameState = (chess: Chess): GameState => ({
  fen: chess.fen(),
  turn: chess.turn(),
  isCheck: chess.isCheck(),
  isCheckmate: chess.isCheckmate(),
  isDraw: chess.isDraw(),
  history: chess.history(),
});
