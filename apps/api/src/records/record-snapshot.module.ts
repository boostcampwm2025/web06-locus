import { Module } from '@nestjs/common';
import { OutboxModule } from '@/outbox/outbox.module';
import { RecordSnapshotService } from './services/records-snapshot.service';
import { RecordSnapshotPublisher } from './services/records-snapshot-publisher.service';

/**
 * 검색 동기화 이벤트 발행 모듈
 * - 기록 모듈과 태그 모듈이 함께 쓰므로 순환 의존 없이 따로 둔다.
 */
@Module({
  imports: [OutboxModule],
  providers: [RecordSnapshotService, RecordSnapshotPublisher],
  exports: [RecordSnapshotPublisher],
})
export class RecordSnapshotModule {}
