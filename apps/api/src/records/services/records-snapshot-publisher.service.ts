import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OutboxService } from '@/outbox/outbox.service';
import {
  AGGREGATE_TYPE,
  OutboxEventType,
} from '@/common/constants/event-types.constants';
import { RecordSnapshotService } from './records-snapshot.service';

/**
 * 검색 문서(기록 스냅샷)를 Outbox에 싣는다.
 * - 기록, 태그, 이미지처럼 어느 테이블이 바뀌든 검색 문서에 들어가는 값이 바뀌면 이 클래스로 발행한다.
 */
@Injectable()
export class RecordSnapshotPublisher {
  constructor(
    private readonly recordSnapshotService: RecordSnapshotService,
    private readonly outboxService: OutboxService,
  ) {}

  /**
   * records 행을 id 순서로 잠그고, 아직 남아 있는 기록 id를 돌려준다.
   * - records 행을 바꾸지 않는 변경(이미지, 태그 등)도 같은 기록의 다른 변경과 줄을 세워,
   *   스냅샷 내용과 outbox id 순서가 어긋나지 않게 한다.
   * - 값을 바꾸기 전에 호출한다.
   */
  async lockRecords(
    tx: Prisma.TransactionClient,
    recordIds: bigint[],
  ): Promise<bigint[]> {
    const ids = [...new Set(recordIds)].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    if (ids.length === 0) return [];

    const rows = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
      SELECT id FROM locus.records
      WHERE id IN (${Prisma.join(ids)})
      ORDER BY id
      FOR UPDATE
    `);

    return rows.map((row) => row.id);
  }

  /**
   * 변경이 반영된 같은 트랜잭션 안에서 "이 시점의 기록 전체 상태"를 Outbox에 싣는다.
   * - 컨슈머는 outbox id를 버전으로 ES를 덮어쓰므로, 중복·지연 이벤트가 와도 안전하다
   */
  async publish(
    tx: Prisma.TransactionClient,
    eventType: OutboxEventType,
    recordId: bigint,
  ): Promise<void> {
    const payload = await this.recordSnapshotService.buildSnapshot(
      tx,
      recordId,
    );

    await this.outboxService.publish(tx, {
      aggregateType: AGGREGATE_TYPE.RECORD,
      aggregateId: recordId.toString(),
      eventType,
      payload,
    });
  }
}
