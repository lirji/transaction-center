package com.lrj.trade.server.recovery;

import com.zaxxer.hikari.HikariDataSource;
import java.util.UUID;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.testcontainers.containers.Network;
import org.testcontainers.mysql.MySQLContainer;
import static org.junit.jupiter.api.Assertions.*;

/** 测试专用双节点。复制控制只在本次创建的容器内执行，不接收外部连接串。 */
final class RecoveryDatabase extends DelegatingDataSource implements AutoCloseable {
    private final MySQLContainer source;
    private final MySQLContainer replica;
    private HikariDataSource pool;

    static MySQLContainer node(Network network, int id) {
        return new MySQLContainer("mysql:8.4.11").withNetwork(network).withNetworkAliases("mysql-"+id)
                .withDatabaseName("transaction_recovery").withPassword(UUID.randomUUID().toString())
                .withCommand("mysqld","--server-id="+id,"--log-bin=mysql-bin","--binlog-format=ROW",
                        "--sync-binlog=1","--innodb-flush-log-at-trx-commit=1");
    }

    /** 两个空库初始化完毕后从同一位置开始复制，Flyway 也只在主库执行。 */
    RecoveryDatabase(MySQLContainer source, MySQLContainer replica) throws Exception {
        this.source=source;
        this.replica=replica;
        String password=UUID.randomUUID().toString().replace("-","");
        admin(source,"CREATE USER 'drill'@'%' IDENTIFIED BY '"+password+"'; GRANT REPLICATION SLAVE ON *.* TO 'drill'@'%'");
        String[] position=position();
        admin(replica,"CHANGE REPLICATION SOURCE TO SOURCE_HOST='mysql-11', SOURCE_PORT=3306, "+
                "SOURCE_USER='drill', SOURCE_PASSWORD='"+password+"', GET_SOURCE_PUBLIC_KEY=1, "+
                "SOURCE_LOG_FILE='"+position[0]+"', SOURCE_LOG_POS="+position[1]+", SOURCE_CONNECT_RETRY=1; "+
                "START REPLICA; SET GLOBAL super_read_only=ON");
        connect(source);
    }

    /** 所有提交先完成，隔离旧主并验证真实拒写，复制追平前禁止提升新主。 */
    void promote() throws Exception {
        admin(source,"SET GLOBAL super_read_only=ON");
        assertEquals("1",admin(source,"SELECT @@global.super_read_only"));
        try(var connection=pool.getConnection();var statement=connection.createStatement()) {
            var error=assertThrows(java.sql.SQLException.class,()->statement.executeUpdate(
                    "UPDATE tc_order SET version=version WHERE tenant_id=900001 AND id=0"));
            assertEquals(1290,error.getErrorCode());
        }
        String[] position=position();
        String result=admin(replica,"SELECT SOURCE_POS_WAIT('"+position[0]+"',"+position[1]+",30)");
        assertTrue(result.matches("[0-9]+"),"复制未追平，禁止提升");
        admin(replica,"STOP REPLICA; SET GLOBAL read_only=OFF");
        assertEquals("0",admin(replica,"SELECT @@global.super_read_only"));
        close();
        connect(replica);
    }

    int activeConnections() { return pool.getHikariPoolMXBean().getActiveConnections(); }

    private void connect(MySQLContainer node) {
        pool=new HikariDataSource();
        pool.setJdbcUrl(node.getJdbcUrl()+"?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true");
        pool.setUsername(node.getUsername());
        pool.setPassword(node.getPassword());
        pool.setConnectionTimeout(3000);
        pool.setMaximumPoolSize(10);
        setTargetDataSource(pool);
    }

    private String[] position() throws Exception {
        String[] fields=admin(source,"SHOW BINARY LOG STATUS").split("\\t");
        assertTrue(fields[0].matches("mysql-bin[.][0-9]+") && fields[1].matches("[0-9]+"));
        return fields;
    }

    private static String admin(MySQLContainer node,String sql) throws Exception {
        var result=node.execInContainer("sh","-c",
                "MYSQL_PWD=\"$MYSQL_ROOT_PASSWORD\" mysql -uroot -N -B -e \"$1\"","mysql",sql);
        // 控制语句可能含临时复制凭据，失败时只记录阶段和错误号。
        if(result.getExitCode()!=0) {
            var code=java.util.regex.Pattern.compile("ERROR [0-9]+").matcher(result.getStderr());
            throw new IllegalStateException(sql.split(" ")[0]+" failed "+(code.find()?code.group():""));
        }
        return result.getStdout().strip();
    }

    @Override public void close() { pool.close(); }
}
