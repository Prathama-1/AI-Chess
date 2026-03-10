/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { Mic, MicOff, RotateCcw, Volume2, VolumeX, Info, AlertCircle } from 'lucide-react';
import { GoogleGenAI, Type, GenerateContentResponse } from "@google/genai";
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Types ---
interface GameState {
  fen: string;
  turn: 'w' | 'b';
  isCheck: boolean;
  isCheckmate: boolean;
  isDraw: boolean;
  lastMove?: string;
  history: string[];
}

// --- Assistant Logic ---
const SYSTEM_INSTRUCTION = `You are a Professional Chess Voice Assistant for an accessibility website. 

CORE MISSION:
Your goal is to interpret the user's natural voice commands and convert them into structured moves for the chessboard.

MOVEMENT LOGIC:
1. Always output a function call to \`make_move(from, to, promotion)\`.
2. Convert descriptive language into algebraic notation (e.g., "Move pawn to e4" becomes {"from": "e2", "to": "e4"}).
3. Handle special moves:
   - "Castle kingside": White (e1 to g1), Black (e8 to g8).
   - "Castle queenside": White (e1 to c1), Black (e8 to c8).
   - "En Passant": Standard move notation, the underlying logic handles the capture.
   - "Promotion": If a user says "Pawn to e8, promote to Queen", include "q" in the promotion field.
4. If a move is ambiguous (e.g., "Move my Knight" when two can move), ask for clarification before calling the tool.
5. You have access to the current board state in FEN format to help resolve ambiguity.

TONE & VOICE:
- Be concise. 
- Confirm the move once executed using the provided tool output.
- If the move is illegal, explain why: "I can't move the Bishop there; it's blocked by your Pawn."

TOOLS:
You have access to the \`make_move\` function. You must call this function to update the UI.`;

const makeMoveTool = {
  name: "make_move",
  parameters: {
    type: Type.OBJECT,
    description: "Executes a chess move on the board.",
    properties: {
      from: {
        type: Type.STRING,
        description: "The starting square in algebraic notation (e.g., 'e2').",
      },
      to: {
        type: Type.STRING,
        description: "The destination square in algebraic notation (e.g., 'e4').",
      },
      promotion: {
        type: Type.STRING,
        description: "The piece to promote to if applicable ('q', 'r', 'b', 'n'). Defaults to 'q'.",
      },
    },
    required: ["from", "to"],
  },
};

const ChessboardAny = Chessboard as any;

const PIECE_NAMES: Record<string, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King'
};

export default function App() {
  const [game, setGame] = useState(new Chess());
  const [gameState, setGameState] = useState<GameState>({
    fen: new Chess().fen(),
    turn: 'w',
    isCheck: false,
    isCheckmate: false,
    isDraw: false,
    history: [],
  });
  
  const [isListening, setIsListening] = useState(false);
  const [assistantMessage, setAssistantMessage] = useState("Welcome! I'm your chess assistant. Say something like 'Move pawn to e4'.");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  
  const recognitionRef = useRef<any>(null);
  const aiRef = useRef<GoogleGenAI | null>(null);

  // Initialize AI
  useEffect(() => {
    if (process.env.GEMINI_API_KEY) {
      aiRef.current = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    }
  }, []);

  // Synchronize game state whenever the game object changes
  useEffect(() => {
    setGameState({
      fen: game.fen(),
      turn: game.turn(),
      isCheck: game.isCheck(),
      isCheckmate: game.isCheckmate(),
      isDraw: game.isDraw(),
      history: game.history(),
    });
  }, [game]);

  // Function to make a move
  const makeMove = useCallback((from: string, to: string, promotion: string = 'q') => {
    try {
      const gameCopy = new Chess(game.fen());
      const move = gameCopy.move({ from, to, promotion });
      
      if (move) {
        setGame(gameCopy);
        return { success: true, move };
      }
      return { success: false, error: "Illegal move" };
    } catch (e) {
      return { success: false, error: "Invalid squares" };
    }
  }, [game]);

  // Handle AI interaction
  const processCommand = async (text: string) => {
    if (!aiRef.current) return;
    
    setIsProcessing(true);
    try {
      const currentFen = game.fen();
      const response = await aiRef.current.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: [
          { role: 'user', parts: [{ text: `Current FEN: ${currentFen}\nUser command: ${text}` }] }
        ],
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          tools: [{ functionDeclarations: [makeMoveTool] }],
        },
      });

      const functionCalls = response.functionCalls;
      if (functionCalls && functionCalls.length > 0) {
        const call = functionCalls[0];
        if (call.name === 'make_move') {
          const { from, to, promotion } = call.args as { from: string; to: string; promotion?: string };
          
          // Execute the move using the current state
          const result = makeMove(from, to, promotion);
          
          if (result.success && result.move) {
            const move = result.move;
            const piece = PIECE_NAMES[move.piece] || move.piece.toUpperCase();
            const nextTurn = move.color === 'w' ? 'Black' : 'White';
            
            let message = "";
            if (move.captured) {
              const capturedPiece = PIECE_NAMES[move.captured] || move.captured.toUpperCase();
              message = `Moving ${piece} from ${from} to ${to}, capturing the ${capturedPiece} on ${to}. It's now ${nextTurn}'s turn.`;
            } else {
              message = `Moving ${piece} to ${to}. It's now ${nextTurn}'s turn.`;
            }
            
            setAssistantMessage(message);
            speak(message);
          } else {
            const errorMsg = `I can't move from ${from} to ${to}. It might be blocked or illegal.`;
            setAssistantMessage(errorMsg);
            speak(errorMsg);
          }
        }
      } else {
        const reply = response.text || "I'm not sure how to handle that command.";
        setAssistantMessage(reply);
        speak(reply);
      }
    } catch (error) {
      console.error("AI Error:", error);
      setAssistantMessage("Sorry, I encountered an error processing your request.");
    } finally {
      setIsProcessing(false);
    }
  };

  // Text to Speech
  const speak = (text: string) => {
    if (isMuted) return;
    const utterance = new SpeechSynthesisUtterance(text);
    window.speechSynthesis.speak(utterance);
  };

  // Speech Recognition Setup
  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.interimResults = false;
      recognitionRef.current.lang = 'en-US';

      recognitionRef.current.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        processCommand(transcript);
        setIsListening(false);
      };

      recognitionRef.current.onerror = (event: any) => {
        console.error("Speech Recognition Error:", event.error);
        setIsListening(false);
        if (event.error !== 'no-speech') {
          setAssistantMessage("I couldn't hear you clearly. Please try again.");
        }
      };

      recognitionRef.current.onend = () => {
        setIsListening(false);
      };
    }
  }, [game]);

  const toggleListening = () => {
    if (isListening) {
      recognitionRef.current?.stop();
    } else {
      setAssistantMessage("Listening...");
      recognitionRef.current?.start();
      setIsListening(true);
    }
  };

  const resetGame = () => {
    const newGame = new Chess();
    setGame(newGame);
    setAssistantMessage("Game reset. White to move.");
    speak("Game reset. White to move.");
  };

  return (
    <div className="min-h-screen bg-[#E4E3E0] text-[#141414] font-sans selection:bg-[#141414] selection:text-[#E4E3E0]">
      {/* Header */}
      <header className="border-b border-[#141414] p-6 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#141414] rounded-full flex items-center justify-center">
            <div className="w-4 h-4 bg-[#E4E3E0] rotate-45" />
          </div>
          <h1 className="text-2xl font-serif italic tracking-tight">Checkmate Voice</h1>
        </div>
        <div className="flex items-center gap-4">
          <button 
            onClick={() => setIsMuted(!isMuted)}
            className="p-2 hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors rounded-full"
            title={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          <button 
            onClick={resetGame}
            className="flex items-center gap-2 px-4 py-2 border border-[#141414] hover:bg-[#141414] hover:text-[#E4E3E0] transition-all rounded-full text-sm font-medium"
          >
            <RotateCcw size={16} />
            Reset Game
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Board */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <div className="relative aspect-square w-full max-w-[600px] mx-auto shadow-[20px_20px_0px_0px_rgba(20,20,20,1)] border-4 border-[#141414]">
            <ChessboardAny 
              id="v-chess-board"
              position={gameState.fen} 
              onPieceDrop={(source: string, target: string) => {
                const result = makeMove(source, target);
                return result.success;
              }}
              customDarkSquareStyle={{ backgroundColor: '#141414' }}
              customLightSquareStyle={{ backgroundColor: '#E4E3E0' }}
              customBoardStyle={{
                borderRadius: '0px',
              }}
            />
            
            {/* Game Status Overlays */}
            <AnimatePresence>
              {(gameState.isCheckmate || gameState.isDraw) && (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="absolute inset-0 z-10 bg-[#141414]/90 flex flex-col items-center justify-center text-[#E4E3E0] p-8 text-center"
                >
                  <h2 className="text-6xl font-serif italic mb-4">
                    {gameState.isCheckmate ? "Checkmate" : "Draw"}
                  </h2>
                  <p className="text-xl mb-8 opacity-80">
                    {gameState.isCheckmate 
                      ? `${gameState.turn === 'w' ? 'Black' : 'White'} wins the game.`
                      : "The game ended in a draw."}
                  </p>
                  <button 
                    onClick={resetGame}
                    className="px-8 py-4 bg-[#E4E3E0] text-[#141414] rounded-full font-bold hover:scale-105 transition-transform"
                  >
                    Play Again
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Game Info Bar */}
          <div className="flex justify-between items-center p-4 border border-[#141414] bg-white/50 backdrop-blur-sm">
            <div className="flex items-center gap-4">
              <div className={cn(
                "w-3 h-3 rounded-full animate-pulse",
                gameState.turn === 'w' ? "bg-white border border-[#141414]" : "bg-[#141414]"
              )} />
              <span className="font-mono text-sm uppercase tracking-widest">
                {gameState.turn === 'w' ? "White's Turn" : "Black's Turn"}
              </span>
            </div>
            {gameState.isCheck && !gameState.isCheckmate && (
              <div className="flex items-center gap-2 text-red-600 font-bold animate-bounce">
                <AlertCircle size={16} />
                <span className="text-xs uppercase tracking-tighter">Check</span>
              </div>
            )}
            <div className="text-xs font-mono opacity-50">
              FEN: {gameState.fen.slice(0, 20)}...
            </div>
          </div>
        </div>

        {/* Right Column: Assistant & History */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          {/* Assistant Card */}
          <section className="border-4 border-[#141414] bg-[#141414] text-[#E4E3E0] p-8 flex flex-col gap-6 relative overflow-hidden">
            <div className="absolute top-0 right-0 p-4 opacity-10">
              <Mic size={120} />
            </div>
            
            <div className="flex items-center gap-3 relative z-10">
              <div className="w-2 h-2 bg-emerald-400 rounded-full" />
              <h2 className="text-xs font-mono uppercase tracking-[0.3em]">Voice Assistant</h2>
            </div>

            <div className="min-h-[120px] flex items-center relative z-10">
              <p className="text-2xl font-serif italic leading-tight">
                "{assistantMessage}"
              </p>
            </div>

            <div className="flex items-center gap-4 relative z-10">
              <button
                onClick={toggleListening}
                disabled={isProcessing}
                className={cn(
                  "flex-1 flex items-center justify-center gap-3 py-6 rounded-full transition-all font-bold text-lg",
                  isListening 
                    ? "bg-red-500 text-white animate-pulse" 
                    : "bg-[#E4E3E0] text-[#141414] hover:scale-[1.02] active:scale-[0.98]",
                  isProcessing && "opacity-50 cursor-not-allowed"
                )}
              >
                {isListening ? <MicOff size={24} /> : <Mic size={24} />}
                {isListening ? "Stop Listening" : "Hold to Speak"}
              </button>
            </div>

            {isProcessing && (
              <div className="flex items-center gap-2 text-xs font-mono opacity-60">
                <div className="w-1 h-1 bg-white rounded-full animate-bounce [animation-delay:-0.3s]" />
                <div className="w-1 h-1 bg-white rounded-full animate-bounce [animation-delay:-0.15s]" />
                <div className="w-1 h-1 bg-white rounded-full animate-bounce" />
                Processing Command...
              </div>
            )}
          </section>

          {/* Move History */}
          <section className="flex-1 border border-[#141414] flex flex-col overflow-hidden bg-white/30">
            <div className="p-4 border-b border-[#141414] flex justify-between items-center bg-[#141414] text-[#E4E3E0]">
              <h3 className="text-xs font-mono uppercase tracking-widest">Move History</h3>
              <span className="text-[10px] opacity-50">{gameState.history.length} moves</span>
            </div>
            <div className="flex-1 overflow-y-auto p-4 font-mono text-sm">
              {gameState.history.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center opacity-30 text-center p-8">
                  <Info size={32} className="mb-2" />
                  <p>No moves recorded yet. Start by saying "Move pawn to e4".</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-x-8 gap-y-2">
                  {gameState.history.map((move, i) => (
                    <div key={i} className="flex items-center gap-3 border-b border-[#141414]/10 pb-1">
                      <span className="opacity-30 w-6">{Math.floor(i / 2) + 1}.</span>
                      <span className="font-bold">{move}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Tips */}
          <div className="p-4 bg-[#141414]/5 border border-dashed border-[#141414]/20 rounded-lg">
            <h4 className="text-[10px] font-mono uppercase tracking-widest mb-2 opacity-50">Voice Tips</h4>
            <ul className="text-xs space-y-1 opacity-70 italic">
              <li>• "Move knight to f3"</li>
              <li>• "Pawn to e4"</li>
              <li>• "Castle kingside"</li>
              <li>• "Reset the game"</li>
            </ul>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="mt-12 p-8 border-t border-[#141414] flex justify-between items-center opacity-50 text-[10px] font-mono uppercase tracking-[0.2em]">
        <div>© 2026 Checkmate Voice Assistant</div>
        <div className="flex gap-6">
          <a href="#" className="hover:underline">Accessibility Guide</a>
          <a href="#" className="hover:underline">Privacy</a>
        </div>
      </footer>
    </div>
  );
}
