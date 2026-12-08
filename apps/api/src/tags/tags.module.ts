import { Module } from '@nestjs/common';
import { TagsController } from './tags.controller';
import { TagsService } from './tags.services';
import { JwtModule } from '@/jwt/jwt.module';
import { RecordSnapshotModule } from '@/records/record-snapshot.module';

@Module({
  imports: [JwtModule, RecordSnapshotModule],
  controllers: [TagsController],
  providers: [TagsService],
  exports: [TagsService],
})
export class TagsModule {}
