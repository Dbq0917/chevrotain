import { expect } from "chai";
import type { CstNode } from "@chevrotain/types";
import { CstParser } from "../../src/parse/parser/traits/parser_traits.js";
import { Lexer } from "../../src/scan/lexer_public.js";
import { createToken } from "../../src/scan/tokens_public.js";

describe("parser recovery limits", () => {
  const Num = createToken({ name: "Num", pattern: /\d+/ });
  const Plus = createToken({ name: "Plus", pattern: /\+/ });
  const Semi = createToken({ name: "Semi", pattern: /;/ });
  const LParen = createToken({ name: "LParen", pattern: /\(/ });
  const RParen = createToken({ name: "RParen", pattern: /\)/ });
  const WhiteSpace = createToken({
    name: "WhiteSpace",
    pattern: /\s+/,
    group: Lexer.SKIPPED,
  });
  const AllTokens = [WhiteSpace, Num, Plus, Semi, LParen, RParen];
  const lexer = new Lexer(AllTokens);

  class RecoveryParser extends CstParser {
    constructor() {
      super(AllTokens, { recoveryEnabled: true, maxLookahead: 3 });
      this.performSelfAnalysis();
    }

    public statement = this.RULE("statement", () => {
      this.CONSUME(Num);
      this.CONSUME(Plus);
      this.CONSUME2(Num);
      this.CONSUME(Semi);
    });

    public top = this.RULE("top", () => {
      this.MANY(() => this.SUBRULE(this.statement));
    });

    public expr = this.RULE("expr", () => {
      this.OR([
        {
          ALT: () => {
            this.CONSUME(LParen);
            this.SUBRULE(this.expr);
            this.CONSUME(RParen);
          },
        },
        { ALT: () => this.CONSUME(Num) },
      ]);
    });
  }

  it("reports every error without dropping valid statements", () => {
    let input = "";
    for (let i = 0; i < 400; i++) {
      input += `${i} +;\n`;
    }
    for (let i = 0; i < 1600; i++) {
      input += `${i} + ${i};\n`;
    }

    const lexResult = lexer.tokenize(input);
    const parser = new RecoveryParser();
    parser.input = lexResult.tokens;
    const cst = parser.top();
    const statements = cst.children.statement as CstNode[];

    expect(parser.errors).to.have.lengthOf(400);
    expect(parser.errors[0].token.startLine).to.equal(1);
    expect(parser.errors.at(-1)!.token.startLine).to.equal(400);
    expect(statements).to.have.lengthOf(2000);
    expect(
      statements.filter((statement) => {
        const numbers = statement.children.Num as Array<{
          image: string;
          isInsertedInRecovery?: boolean;
        }>;
        return (
          numbers.length === 2 &&
          numbers.every(
            (number) =>
              number.image !== "" && number.isInsertedInRecovery !== true,
          )
        );
      }),
    ).to.have.lengthOf(1600);
  });

  it("turns parser stack exhaustion into a normal recognition error", () => {
    const input = "(".repeat(5000) + "1" + ")".repeat(5000);
    const lexResult = lexer.tokenize(input);
    const parser = new RecoveryParser();
    parser.input = lexResult.tokens;

    let result: CstNode | undefined;
    expect(() => {
      result = parser.expr();
    }).to.not.throw();
    expect(result!.recoveredNode).to.equal(true);
    expect(parser.errors).to.have.lengthOf(1);
    expect(parser.errors[0].name).to.equal("NoViableAltException");
    expect(parser.errors[0].token.startColumn).to.be.greaterThan(1);
  });
});
