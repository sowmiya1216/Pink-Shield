import React from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('PinkShield UI ErrorBoundary caught:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendly = this.state.message;
    try {
      const parsed = JSON.parse(this.state.message) as { error?: string; operationType?: string };
      if (parsed?.error) {
        friendly = `Unable to complete action (${parsed.operationType || 'database'}): ${parsed.error}`;
      }
    } catch {
      // keep raw message
    }

    return (
      <div className="min-h-screen bg-[#FDF8FA] flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-[#F2DCE5] rounded-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#FCE7F3] flex items-center justify-center text-[#BE185D]">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#1E1118] mb-2">
            Something went wrong
          </h1>
          <p className="text-sm text-[#6B4C5B] mb-6 break-words">{friendly}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Reload PinkShield
          </button>
        </div>
      </div>
    );
  }
}
