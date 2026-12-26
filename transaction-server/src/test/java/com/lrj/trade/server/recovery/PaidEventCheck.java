package com.lrj.trade.server.recovery;

import com.lrj.trade.core.OrderPaidEventCodec;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;

/** 按真实 ACK 所在分区和位点逐笔回读，先于本地提交的重复投递不计作新收款。 */
final class PaidEventCheck {
    private PaidEventCheck() {}

    static int read(String bootstrap,JdbcTemplate jdbc) {
        var pending=new HashMap<TopicPartition,Map<Long,String>>();
        var originals=new HashMap<String,String>();
        jdbc.query("SELECT published_topic,published_partition,published_offset,event_id,payload FROM tc_outbox WHERE event_type='trade.order-paid.v1'",rs->{
            var partition=new TopicPartition(rs.getString(1),rs.getInt(2));
            assertNull(pending.computeIfAbsent(partition,k->new HashMap<>()).put(rs.getLong(3),rs.getString(4)));
            assertNull(originals.put(rs.getString(4),rs.getString(5)));
        });
        assertFalse(pending.isEmpty());
        try(var consumer=new KafkaConsumer<String,String>(Map.of("bootstrap.servers",bootstrap,
                "enable.auto.commit","false","default.api.timeout.ms",10000),
                new StringDeserializer(),new StringDeserializer())) {
            consumer.assign(pending.keySet());
            pending.forEach((partition,records)->consumer.seek(partition,Collections.min(records.keySet())));
            long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(30);
            int seen=0;
            while(seen<originals.size() && System.nanoTime()<end) {
                for(var record:consumer.poll(Duration.ofMillis(500))) {
                    var positions=pending.get(new TopicPartition(record.topic(),record.partition()));
                    String expected=positions.remove(record.offset());
                    var event=OrderPaidEventCodec.decode(record.value());
                    assertEquals(originals.get(event.eventId()),record.value());
                    if(expected!=null) {
                        assertEquals(expected,event.eventId());
                        seen++;
                    }
                }
            }
            assertEquals(originals.size(),seen);
            return seen;
        }
    }
}
