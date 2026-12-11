/**
 * Bet Grading Helper Functions
 *
 * Provides automatic grading logic for different market types:
 * - Moneyline: bet on the game winner
 * - Spread: bet on a team to cover the point spread
 * - Total: bet on over/under combined score
 */

// GradeResult matches Swift GradeResult enum: win, loss, push
export type GradeResult = 'win' | 'loss' | 'push' | 'deferred' | 'manual';

/** These results must not be written onto a bet and must not settle. */
export function leaveOpen(result: GradeResult): boolean {
  return result === 'deferred' || result === 'manual';
}

/**
 * Player props and futures are not gradeable from a final score.
 *
 * refresh_live_scores and the catch-up job used to call gradeBet on every
 * accepted bet. Props fell through to the default branch, came back as a
 * push, and were settled — about five minutes after the game went final,
 * before grade_player_props (which only looks at still-open bets) could run.
 * Callers must leave a deferred market untouched. A future is settled by
 * settle_outright once an admin records the winner, not from a score.
 */
export function isDeferredMarket(market: string | null | undefined): boolean {
  const name = (market ?? '').toLowerCase();
  return name === 'player_prop' || name === 'outright' || name === 'futures';
}

export interface BetInfo {
  id: string;
  market: string; // market type: 'moneyline', 'spread', 'total'
  side: string;   // the side the bettor picked (e.g., "Lakers", "Lakers -3.5", "Over 220.5")
}

export interface EventScores {
  homeScore: number;
  awayScore: number;
  homeTeam: string;
  awayTeam: string;
}

export interface GradeOutcome {
  result: GradeResult;
  gradeDetails: string; // Human-readable explanation
}

/**
 * Extracts a numeric value from a string using regex.
 * Handles formats like "-3.5", "+7", "220.5", etc.
 * Returns null if no number found.
 */
function extractNumericValue(str: string): number | null {
  // The line is the last number. The first number is often the team:
  // "Philadelphia 76ers -1.5" and "San Francisco 49ers +3.5". Reading the
  // first one graded the 76ers -1.5 (lost 98-107) as a win, because 76 was
  // used as the spread.
  const matches = str.match(/-?\d+\.?\d*/g);
  if (!matches || matches.length === 0) return null;
  const value = parseFloat(matches[matches.length - 1]);
  return Number.isNaN(value) ? null : value;
}

/**
 * Determines if a side string indicates the home team.
 * The side can be just the team name or include spread/point info.
 */
function isHomeTeamSide(side: string, homeTeam: string, awayTeam: string): boolean {
  // Normalize for comparison (lowercase, trim)
  const normalizedSide = side.toLowerCase().trim();
  const normalizedHome = homeTeam.toLowerCase().trim();
  const normalizedAway = awayTeam.toLowerCase().trim();

  // Check if side starts with or contains the home team name
  // This handles cases like "Lakers" or "Lakers -3.5"
  if (normalizedSide.startsWith(normalizedHome) || normalizedSide.includes(normalizedHome)) {
    return true;
  }

  // If it contains away team, it's not home
  if (normalizedSide.startsWith(normalizedAway) || normalizedSide.includes(normalizedAway)) {
    return false;
  }

  // Default to false if we can't determine
  return false;
}

/**
 * Grades a moneyline bet.
 * Moneyline is simply picking the game winner.
 *
 * Rules:
 * - If bettor's team scored more points → won
 * - If bettor's team scored fewer points → lost
 * - If scores are tied → push (stake returned)
 */
export function gradeMoneylineBet(bet: BetInfo, scores: EventScores): GradeOutcome {
  const { homeScore, awayScore, homeTeam, awayTeam } = scores;

  // Determine which team the bettor picked
  const bettorPickedHome = isHomeTeamSide(bet.side, homeTeam, awayTeam);
  const bettorTeam = bettorPickedHome ? homeTeam : awayTeam;
  const bettorScore = bettorPickedHome ? homeScore : awayScore;
  const opponentScore = bettorPickedHome ? awayScore : homeScore;

  const finalScoreStr = `Final: ${awayScore}-${homeScore}`;

  if (bettorScore > opponentScore) {
    return {
      result: 'win',
      gradeDetails: `Moneyline: ${bettorTeam} won. ${finalScoreStr}`,
    };
  } else if (bettorScore < opponentScore) {
    return {
      result: 'loss',
      gradeDetails: `Moneyline: ${bettorTeam} lost. ${finalScoreStr}`,
    };
  } else {
    // Tie game - push
    return {
      result: 'push',
      gradeDetails: `Moneyline: Game tied. ${finalScoreStr}`,
    };
  }
}

/**
 * Grades a spread bet.
 * The bettor wins if their team's adjusted score (score + spread) beats the opponent.
 *
 * Example: "Lakers -3.5" means Lakers need to win by more than 3.5 points.
 *   - Lakers 105, Opponent 100: 105 + (-3.5) = 101.5 > 100 → won
 *   - Lakers 103, Opponent 100: 103 + (-3.5) = 99.5 < 100 → lost
 *
 * Example: "Celtics +7" means Celtics can lose by up to 6.5 and still win the bet.
 *   - Celtics 95, Opponent 100: 95 + 7 = 102 > 100 → won
 *   - Celtics 90, Opponent 100: 90 + 7 = 97 < 100 → lost
 */
export function gradeSpreadBet(bet: BetInfo, scores: EventScores): GradeOutcome {
  const { homeScore, awayScore, homeTeam, awayTeam } = scores;

  // Extract the spread value from the side string
  const spread = extractNumericValue(bet.side);
  if (spread === null) {
    return {
      result: 'push',
      gradeDetails: `Spread: Could not parse spread from "${bet.side}". Treating as push.`,
    };
  }

  // Determine which team the bettor picked
  const bettorPickedHome = isHomeTeamSide(bet.side, homeTeam, awayTeam);
  const bettorTeam = bettorPickedHome ? homeTeam : awayTeam;
  const bettorScore = bettorPickedHome ? homeScore : awayScore;
  const opponentScore = bettorPickedHome ? awayScore : homeScore;

  // Calculate adjusted score
  const adjustedScore = bettorScore + spread;
  const finalScoreStr = `Final: ${awayScore}-${homeScore}`;
  const spreadStr = spread >= 0 ? `+${spread}` : `${spread}`;

  if (adjustedScore > opponentScore) {
    return {
      result: 'win',
      gradeDetails: `Spread: ${bettorTeam} ${spreadStr} covered (${bettorScore}${spreadStr}=${adjustedScore} > ${opponentScore}). ${finalScoreStr}`,
    };
  } else if (adjustedScore < opponentScore) {
    return {
      result: 'loss',
      gradeDetails: `Spread: ${bettorTeam} ${spreadStr} did not cover (${bettorScore}${spreadStr}=${adjustedScore} < ${opponentScore}). ${finalScoreStr}`,
    };
  } else {
    // Exactly equal - push
    return {
      result: 'push',
      gradeDetails: `Spread: ${bettorTeam} ${spreadStr} pushed (${bettorScore}${spreadStr}=${adjustedScore} = ${opponentScore}). ${finalScoreStr}`,
    };
  }
}

/**
 * Grades a total (over/under) bet.
 * The bettor picks whether the combined score will be over or under a specified total.
 *
 * Example: "Over 220.5" - combined score needs to be 221+ to win
 * Example: "Under 220.5" - combined score needs to be 220 or less to win
 */
export function gradeTotalBet(bet: BetInfo, scores: EventScores): GradeOutcome {
  const { homeScore, awayScore } = scores;

  // Extract the total value from the side string
  const total = extractNumericValue(bet.side);
  if (total === null) {
    return {
      result: 'push',
      gradeDetails: `Total: Could not parse total from "${bet.side}". Treating as push.`,
    };
  }

  // Determine if it's an over or under bet
  const normalizedSide = bet.side.toLowerCase();
  const isOver = normalizedSide.includes('over');
  const isUnder = normalizedSide.includes('under');

  if (!isOver && !isUnder) {
    return {
      result: 'push',
      gradeDetails: `Total: Could not determine over/under from "${bet.side}". Treating as push.`,
    };
  }

  const combinedScore = homeScore + awayScore;
  const finalScoreStr = `Final: ${awayScore}-${homeScore} (Total: ${combinedScore})`;

  if (combinedScore > total) {
    // Over wins, under loses
    if (isOver) {
      return {
        result: 'win',
        gradeDetails: `Total: Over ${total} hit (${combinedScore} > ${total}). ${finalScoreStr}`,
      };
    } else {
      return {
        result: 'loss',
        gradeDetails: `Total: Under ${total} missed (${combinedScore} > ${total}). ${finalScoreStr}`,
      };
    }
  } else if (combinedScore < total) {
    // Under wins, over loses
    if (isUnder) {
      return {
        result: 'win',
        gradeDetails: `Total: Under ${total} hit (${combinedScore} < ${total}). ${finalScoreStr}`,
      };
    } else {
      return {
        result: 'loss',
        gradeDetails: `Total: Over ${total} missed (${combinedScore} < ${total}). ${finalScoreStr}`,
      };
    }
  } else {
    // Exactly equal - push
    return {
      result: 'push',
      gradeDetails: `Total: Pushed at ${total} (${combinedScore} = ${total}). ${finalScoreStr}`,
    };
  }
}

/**
 * Grades a team total bet.
 * The bettor picks whether an individual team's score will be over or under a specified total.
 *
 * Example: "Lakers Over 110.5" - Lakers need to score 111+ to win
 * Example: "Celtics Under 108.5" - Celtics need to score 108 or less to win
 */
export function gradeTeamTotalBet(bet: BetInfo, scores: EventScores): GradeOutcome {
  const { homeScore, awayScore, homeTeam, awayTeam } = scores;

  // Extract the total value from the side string
  const total = extractNumericValue(bet.side);
  if (total === null) {
    return {
      result: 'push',
      gradeDetails: `Team Total: Could not parse total from "${bet.side}". Treating as push.`,
    };
  }

  // Determine if it's an over or under bet
  const normalizedSide = bet.side.toLowerCase();
  const isOver = normalizedSide.includes('over');
  const isUnder = normalizedSide.includes('under');

  if (!isOver && !isUnder) {
    return {
      result: 'push',
      gradeDetails: `Team Total: Could not determine over/under from "${bet.side}". Treating as push.`,
    };
  }

  // Determine which team this bet is for
  const bettorPickedHome = isHomeTeamSide(bet.side, homeTeam, awayTeam);
  const teamName = bettorPickedHome ? homeTeam : awayTeam;
  const teamScore = bettorPickedHome ? homeScore : awayScore;
  const finalScoreStr = `Final: ${awayScore}-${homeScore} (${teamName}: ${teamScore})`;

  if (teamScore > total) {
    if (isOver) {
      return {
        result: 'win',
        gradeDetails: `Team Total: ${teamName} Over ${total} hit (${teamScore} > ${total}). ${finalScoreStr}`,
      };
    } else {
      return {
        result: 'loss',
        gradeDetails: `Team Total: ${teamName} Under ${total} missed (${teamScore} > ${total}). ${finalScoreStr}`,
      };
    }
  } else if (teamScore < total) {
    if (isUnder) {
      return {
        result: 'win',
        gradeDetails: `Team Total: ${teamName} Under ${total} hit (${teamScore} < ${total}). ${finalScoreStr}`,
      };
    } else {
      return {
        result: 'loss',
        gradeDetails: `Team Total: ${teamName} Over ${total} missed (${teamScore} < ${total}). ${finalScoreStr}`,
      };
    }
  } else {
    return {
      result: 'push',
      gradeDetails: `Team Total: ${teamName} pushed at ${total} (${teamScore} = ${total}). ${finalScoreStr}`,
    };
  }
}


/**
 * Grades an odd/even bet on the combined final score.
 *
 * Included because it settles from the final score alone. The Odds API sells
 * odds for quarters, halves and player props too, but /scores returns only
 * aggregate team totals — so those cannot be graded here at any price, and
 * shipping them would mean handing every settlement back to the organizer.
 *
 * There is no push: a total is either odd or even. A 0-0 game is even.
 */
export function gradeOddEvenBet(bet: BetInfo, scores: EventScores): GradeOutcome {
  const { homeScore, awayScore } = scores;
  const combined = homeScore + awayScore;
  const isOdd = Math.abs(combined % 2) === 1;

  // The side string is the label stored by the sync: 'Odd' or 'Even'.
  const pickedOdd = /odd/i.test(bet.side);
  const pickedEven = /even/i.test(bet.side);
  if (!pickedOdd && !pickedEven) {
    return {
      result: 'push',
      gradeDetails: `Odd/Even: could not read a side from "${bet.side}". Treating as push.`,
    };
  }

  const won = pickedOdd ? isOdd : !isOdd;
  const actual = isOdd ? 'odd' : 'even';
  return {
    result: won ? 'win' : 'loss',
    gradeDetails: `Odd/Even: combined ${awayScore}+${homeScore}=${combined} is ${actual}; ` +
      `bet was ${pickedOdd ? 'Odd' : 'Even'}.`,
  };
}

/**
 * Main grading function that dispatches to the appropriate grading logic
 * based on market type.
 *
 * @param bet - The bet information including market type and side
 * @param scores - The final scores of the event
 * @returns The grade result and explanation
 */
export function gradeBet(bet: BetInfo, scores: EventScores): GradeOutcome {
  const marketType = bet.market.toLowerCase();

  switch (marketType) {
    case 'moneyline':
    case 'h2h':
      return gradeMoneylineBet(bet, scores);

    case 'spread':
    case 'spreads':
    case 'alternate_spread':
      return gradeSpreadBet(bet, scores);

    case 'total':
    case 'totals':
    case 'over_under':
    case 'alternate_total':
      return gradeTotalBet(bet, scores);

    case 'team_total':
    case 'team_totals':
      return gradeTeamTotalBet(bet, scores);

    case 'odd_even':
      return gradeOddEvenBet(bet, scores);

    case 'player_prop':
      return {
        result: 'deferred',
        gradeDetails: 'Player prop: left open for grade_player_props. Not graded from the final score.',
      };

    case 'outright':
    case 'futures':
      return {
        result: 'deferred',
        gradeDetails: 'Outright/futures market: left open for settle_outright. Not graded from the score.',
      };

    default:
      return {
        result: 'manual',
        gradeDetails: `Unknown market type "${bet.market}". Left for manual review; not settled.`,
      };
  }
}
