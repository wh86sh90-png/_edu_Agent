import type { ResultRow, RunKind, RunOutput } from '../../shared/ipc';
import type { Evidence } from '../../shared/types';
import type { ModelProvider, StreamEvent } from '../providers/types';
import { PLAN_USAGE_SCOPE } from '../providers/openai-chatgpt/config';
import { makeBarChartPngDataUrl } from './syntheticImage';
import { runTrainingProgressToolLoop } from './toolLoop';
import type { ResultStore } from './results';

type Streamer = ModelProvider & {
  stream(req: Parameters<ModelProvider['stream']>[0], opts?: { toolVariant?: 'namespace' | 'additional_tools' }): AsyncIterable<StreamEvent>;
};

export interface RunnerDeps {
  provider: Streamer;
  results: ResultStore;
  /** 공식 엔드포인트를 쓰는 앱 실행은 LIVE, 모의 서버를 쓰는 테스트는 MOCK */
  evidence: Extract<Evidence, 'LIVE' | 'MOCK'>;
  processStartedAt: number;
  /** 사용자가 지정한 모델 슬러그(미지정 시 목록의 첫 모델). 목록에 없으면 오류이며 임의로 다른 모델로 대체하지 않는다. */
  preferredModel?: string;
}

/**
 * 실행 1회당 요청 수를 의도적으로 작게 유지한다.
 * models=1, text=1, stream=1, image=1, tools=2(도구 결과 회신 포함). 재시도/반복 호출 없음.
 */
export class LabRunner {
  constructor(private readonly d: RunnerDeps) {}

  private chosenModel: string | undefined;

  private async pick(): Promise<string> {
    if (this.chosenModel) return this.chosenModel;
    const models = await this.d.provider.listModels();
    return this.choose(models.map((m) => m.slug));
  }

  private choose(slugs: string[]): string {
    const wanted = this.d.preferredModel;
    if (wanted) {
      if (!slugs.includes(wanted)) throw new Error('지정한 모델이 사용 가능한 모델 목록에 없습니다');
      this.chosenModel = wanted;
    } else {
      const first = slugs[0];
      if (!first) throw new Error('사용 가능한 모델이 없습니다');
      this.chosenModel = first;
    }
    return this.chosenModel;
  }

  async signIn(): Promise<ResultRow> {
    const s = await this.d.provider.signIn();
    const ok = s.connected && s.planUsageEnabled;
    return this.d.results.record(
      1,
      ok ? 'PASS' : 'FAIL',
      this.d.evidence,
      ok ? '공식 OAuth 로그인 및 플랜 사용 scope 부여 확인' : `연결됨=${s.connected}, 플랜 사용 scope=${s.planUsageEnabled}`,
    );
  }

  async signOut(): Promise<ResultRow> {
    const r = await this.d.provider.signOut();
    const session = await this.d.provider.getSession();
    const ok = r.localCleared && !session.connected;
    const status = ok && r.remoteRevocation === 'confirmed' ? 'PASS' : 'FAIL';
    return this.d.results.record(8, status, this.d.evidence, `로컬 삭제=${r.localCleared}, 원격 폐기=${r.remoteRevocation}`);
  }

  async run(kind: RunKind): Promise<RunOutput> {
    switch (kind) {
      case 'models': {
        const models = await this.d.provider.listModels();
        if (models.length > 0) this.choose(models.map((m) => m.slug));
        const row = await this.d.results.record(2, models.length > 0 ? 'PASS' : 'FAIL', this.d.evidence, `표시 가능 모델 ${models.length}개`);
        return { summary: models.map((m) => m.slug).join(', ') || '(없음)', row };
      }
      case 'text': {
        const model = await this.pick();
        let text = '';
        let done = false;
        for await (const ev of this.d.provider.stream({ model, input: [{ role: 'user', content: '정확히 OK-M0 라고만 답하세요.' }] })) {
          if (ev.type === 'completed') {
            done = true;
            text = ev.text;
          }
        }
        const ok = done && text.includes('OK-M0');
        const row = await this.d.results.record(3, ok ? 'PASS' : 'FAIL', this.d.evidence, `완료=${done}, 기대 문자열 포함=${text.includes('OK-M0')}`);
        return { summary: text, row };
      }
      case 'stream': {
        const model = await this.pick();
        let deltas = 0;
        let done = false;
        for await (const ev of this.d.provider.stream({ model, input: [{ role: 'user', content: '1부터 5까지 숫자를 쉼표로 구분해 한 줄로 쓰세요.' }] })) {
          if (ev.type === 'delta') deltas += 1;
          if (ev.type === 'completed') done = true;
        }
        const row = await this.d.results.record(4, done && deltas >= 2 ? 'PASS' : 'FAIL', this.d.evidence, `delta ${deltas}개, completed=${done}`);
        return { summary: `delta ${deltas}개`, row };
      }
      case 'image': {
        const model = await this.pick();
        let text = '';
        let done = false;
        for await (const ev of this.d.provider.stream({
          model,
          input: [{ role: 'user', content: [{ type: 'input_text', text: '이 막대 차트에서 가장 높은 막대의 색을 한 단어로 답하세요.' }, { type: 'input_image', image_url: makeBarChartPngDataUrl() }] }],
        })) {
          if (ev.type === 'completed') {
            done = true;
            text = ev.text;
          }
        }
        const correct = /빨강|빨간|red/i.test(text);
        const row = await this.d.results.record(5, done && correct ? 'PASS' : 'FAIL', this.d.evidence, `완료=${done}, 기대 답(빨강) 포함=${correct}`);
        return { summary: text, row };
      }
      case 'tools': {
        const model = await this.pick();
        let note: string;
        let status: 'PASS' | 'FAIL';
        let summary = '';
        try {
          const r = await runTrainingProgressToolLoop(this.d.provider, {
            model,
            prompt: '직원 EMP-0001 의 SAFETY-101 과정 진도율을 도구로 조회해 알려주세요.',
          });
          status = r.toolCalls.length > 0 && /72/.test(r.finalText) ? 'PASS' : 'FAIL';
          note = `도구 호출 ${r.toolCalls.length}회, 최종 응답에 72 포함=${/72/.test(r.finalText)}`;
          summary = r.finalText;
        } catch (e) {
          status = 'FAIL';
          note = `도구 호출 실패: ${(e as Error).message}`;
          summary = note;
        }
        const row = await this.d.results.record(6, status, this.d.evidence, note);
        return { summary, row };
      }
      case 'persistence': {
        const s = await this.d.provider.getSession();
        const prev = this.d.results.get(1);
        const earlier = prev?.at ? Date.parse(prev.at) < this.d.processStartedAt : false;
        if (!s.connected) {
          const row = await this.d.results.record(7, 'FAIL', this.d.evidence, '재시작 후 세션 없음');
          return { summary: '세션 없음', row };
        }
        if (!earlier) {
          return { summary: '이번 실행 이전에 로그인한 기록이 없어 재시작 검증으로 인정하지 않습니다. 앱을 종료한 뒤 다시 실행해 이 버튼을 누르세요.' };
        }
        const row = await this.d.results.record(7, 'PASS', this.d.evidence, '이전 실행의 로그인 세션이 재시작 후에도 유지됨');
        return { summary: '세션 유지 확인', row };
      }
      case 'usage': {
        const u = await this.d.provider.usageInfo();
        const row = await this.d.results.record(9, 'NOT_TESTED', 'MANUAL', `${u.note} (${PLAN_USAGE_SCOPE} 플랜 사용량은 ${u.manageUrl ?? ''} 에서 수동 확인)`);
        return { summary: u.note, row };
      }
    }
  }
}
